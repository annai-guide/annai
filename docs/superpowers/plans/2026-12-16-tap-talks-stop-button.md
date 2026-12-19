# Plan: a tap on Shiori always means "I want to talk"; Stop is its own button

**Date:** 2026-12-16 (written 2026-12-17). **Build:** one branch, `tap-talks` (see §11). **Line numbers** are from main at d2c47b73c; check them again.

## The goal, in the user's words

- 2026-11-29, point 9: "ui may still need some work. … also ui interaction with shiori not very clear... maybe touching her always wake she up? and when she is working, the stop button next to the working will stop her?"
- 2026-11-30, their pick "Tap always talks (Recommended)": "a tap on her always means "I want to talk" (it wakes her, or cuts her off and listens). Stop is always its own button beside "Thinking…" or "Working on…": it stops her without opening the microphone, so the card stands and your music plays on." The dock: `Thinking…  [Stop]   (Shiori: tap to talk)`; asleep: `(Shiori: tap to talk)`. It changes their floor pick of 2026-11-12 ("a tap means stop, and the card stands"): the stop moves to the button; "the card stands" stays.
- 2026-12-16 (U493), "She keeps working and listens (Recommended)": "the microphone opens, what you say joins her turn, and only Stop ends her work ("cuts her off" read as cutting her voice, which a tap still does while she speaks; ending her work is the button's job)."
- Standing, 2026-11-12: "what I prefer is simple and robust solutions. Again that is #1 in our agent rules. DO NOT miss that. Clever design sometimes also means accept known limitations early in design phase to avoid scope creeps and bring in more vectors".

Settled calls this plan builds to (not reopened): the brief's Q1 to Q9, each option (a) of `.superpowers/briefs/tap-mockups-report.md` §2, and Q5 as the user answered it (U493). The pictures in `.superpowers/tap-mockups/` are the target look.

## 1. The route, smallest first

**No new mechanism.** Every stop the build needs already exists as a branch of a `tap()`. The build *moves* those branches into one `stop()` per place that stops today, and the tap falls through to the listening it already has. Net code: about level (branches move; three tap branches go; one small State field comes).

### 1.1 Three `stop()`s, one per place, and Halves' calls the other two

One `stop()` at the top alone would have to reach into each class's privates (`#closeEar`, `#tapping`, `#owed`, `#urgent`, `#readying`): more parts. One per class, each made of code that class already has, is fewer.

- **`Agent.stop()`** (src/core/agent/loop.js, beside `interrupt()` at :1597). Made of `tap()`'s stop branches (:4387-4410) plus the speaker stop of its speaking branch (:4380-4383), without the microphone:
  ```js
  /** The sign's Stop (spec §6.7): her voice (annai's own too), her turn or one still gathering, and her microphone; it opens nothing. Her question's wait stays (the card stands). */
  stop() {
    this.#tapping = null;                       // a tap's microphone still opening closes as it opens (#tapListen's own check)
    if (this.voice?.speaker.speaking) { this.voice.speaker.stop(); for (const u of this.#utterances.values()) u.stop(); }
    const p = this.#pending;
    const own = this.#busy && p?.listening && byTap(p);   // a tap's listening for what her turn waits on: the wait stays
    this.#closeEar();
    if (own) return;
    if (this.#busy || this.#gathering) this.interrupt();   // interrupt() already stops a gathering turn (#stopGathered) and closes the 'after' window
    else this.#setState(this.online() ? 'sleeping' : 'offline');
  }
  ```
  `interrupt()` stays as it is (it is also Halves' and housekeeping's). Its comment ("Tapping Shiori while she works") becomes "The Stop, or Halves' Stop of this half".
- **`Live.stop()`** (src/core/koe/live.js, beside `tap()` at :912). Made of `tap()`'s stop branch (:932-941): the other voice released, `#unmark()`, an urgent note not begun handed to a silent card (`this.c.left?.(this.#owed.sent.splice(0), true); this.#passed()`), then `this.close('tap')`. Plus the Deferred entry's "one more term" (docs/limitations.md :2178): a session she opened by herself that still connects (`this.state === 'opening' && !this.#readying`) hands what it opened for to the silent card the same way (U160). The builder reads that entry's second point too ("a look again at the mark in `#now` before it says the note"): a Stop during the connect must leave no mark that later says the note aloud. Closing with `'tap'` keeps today's meaning of that close (notes waiting kept for the next session, :794 and :821); the close reason stays `'tap'`, an internal name (a rename to `'stop'` touches every `why ===` test for no behaviour: not done).
- **`Halves.stop()`** (src/core/agent/halves.js, replacing `stopKokoro()` at :1298). Its body is `stopKokoro`'s, with the talking half and the live session stopped first:
  ```js
  stop() {
    if (this.sessionOpen) this.live.stop();
    if (this.talking !== this.kokoro) this.talking.stop();   // Koe · Chat's own turn, voice and microphone
    // then stopKokoro's body as it is, with this.kokoro.stop() in place of this.kokoro.interrupt() (it closes Kokoro's microphone and voice when Kokoro is the talking half)
  }
  ```
  `stopKokoro` goes (its one caller is dock.js:324). [Plan check: wrong; its callers are dock.js:324, screens/talk.js:181 (Undo) and screens/settings.js:195 (Erase), and it stays: see Plan check R1.] The Koe note "Kokoro was stopped" (:1313-1315): see builder question B1.

### 1.2 What each tap branch becomes

- **loop.js `tap()` (:4372-4414):**
  - `fresh` branch: unchanged.
  - Speaking branch: unchanged (cuts her voice, `#cut`, listens): "cuts her off and listens".
  - Gathering branch (:4387-4392): **goes.** The tap falls through to `#tapListen()`. The gather already waits while they speak (`#gatherNow`: `this.#speaking` holds it), so the line joins the turn before it starts.
  - Listening / hearing / opening branch (:4393-4406): **becomes** "a tap's microphone still opening: nothing new" (`if (this.#tapping) return 'listening'`, Q3); listening and hearing fall through to `#tapListen()`, which on an open ear claims it for the tap and gives it a fresh 8 s (`#openEarNow` :4107-4111, then `ear.by` at :4458). This ends the known limitation at :1043 (the second tap that closed the opening microphone).
  - Thinking / away branch (:4407-4410): **goes.** Falls through to `#tapListen()` (the busy path).
  - Return type: `'cut' | 'listening' | 'typing'`; `'stopped'` is never returned again (§5).
- **loop.js `#tapListen()` (:4433-4462):**
  - `if (!this.#busy) this.#setState('opening')` becomes `if (!this.#ear) this.#setState('opening')` (busy too: "One moment…" under her, the sign keeps her work; and never over an open ear's "Hearing you").
  - The busy return `if (!p && this.#busy) return;` (:4457) becomes: the tap's ear gets its own 8 s (`by`, `#armEar`), and `#setState('listening')` (shown as below, with the sign's work kept). See §3 for the 8 s.
  - The final `#setState('listening')` keeps "Hearing you" when `this.#speaking`.
- **loop.js `#armEar()` (:4469-4480):** the timer's busy guard lets a **tap's** ear close at its `by` while her turn runs (`ear.owner === 'tap'`); the turn's and the after-window's rules are unchanged. On close while busy the dock goes back to her work (`#setState` with the kept work).
- **loop.js `#speechStopped()` (:4342-4349):** `tapped = this.#window() && !this.#busy` becomes `tapped = this.#window()` (a tap's window while she works says "Listening", Q5); the busy fallback is her work state, not a bare 'thinking' (use the kept work: `#rework()`, §1.3).
- **loop.js `#route()` (:4278-4284, tapped):** after `#turnsEar(ear)` the dock goes back to her work (`#rework()`): the line was heard and joins her turn.
- **halves.js `#liveTapFailed()` (:1122, its check at :1134) and `#idle()` (:1143):** "a tap on a half at work would stop its turn" is no longer true: `this.koeState !== 'live' && this.#idle(this.talking)` becomes `this.koeState !== 'live'`. This fixes the progress row's shape (a tap after a refused Live open, with Koe · Chat at work, started nothing; now it listens). `#idle()` goes if nothing else calls it (grep: only :1134 today).
- **halves.js `tap()` / `#tapNow()`:** unchanged; their return values lose `'stopped'`.
- **live.js `tap()` (:912-947):** the stop branch (:932-941) moves to `Live.stop()`. What is left: the cut branch (unchanged, Q5's Live rule: one audio stream), the Ignoring branch (unchanged, Q8), and a new "listening, its microphone starting, or a tap's open still connecting: nothing new" (`if (this.listening || this.#input || this.#readying) return 'listening'`, Q3). An urgent note not begun, and a session she opened by herself, fall to the last branch, which opens the microphone (`open('tap', { mic: true })`): listening is now what the tap means (the Deferred entry closes).
- **live.js `view` (:393-399):** unchanged names; labels come from the new LABELS (§1.3). The view gets `work` when its name is 'thinking' (the sign says "Thinking…").

### 1.3 What the dock draws from: one new State field, `work`

The dock shows two things now: under her, what the microphone and a tap do; in the sign, her work and a Stop. Today's `State` has one label. Add **`work?: string`**: the sign's words while her turn works ("Thinking…", "Sending…", "Waiting 44 s", "Working on …"), absent when no turn works or she only speaks or listens for an answer. `name` stays as it is (the look), `label` becomes the words under her.

- **loop.js `#setState()` (:777):**
  - A thinking or away call keeps its arguments as the turn's work (`#work = { name, detail }`); `#drain`'s end (`#rest`, :1774) clears it.
  - While a tap's ear is open or opening (`this.#ear?.owner === 'tap' || this.tapOpening`), a thinking or away call is shown as 'listening' (or 'hearing' while `#speaking`, 'opening' while `tapOpening`), with the work kept: the picture `one-listening-while-thinking-after`.
  - `work` = `workWords(#work)` while `this.#busy && !this.#pending` and the shown name is thinking, away, opening, listening or hearing; else absent. `workWords`: `this.#up ? t\`Sending…\` : this.#rate ? t\`Waiting ${seconds} s\` : name === 'away' ? (TIDYING ? t\`Working on tidying up the conversation\` : t\`Working on ${detail}\`) : t\`Thinking…\``.
  - `label` for thinking and away becomes `LABELS.thinking` = "Tap to talk" (see §7); sending and rate no longer change the label, only `work`. `sending` and `rate` stay on the State as they are (plugins read them).
  - `#rework()`: `this.#setState(this.#work?.name ?? 'thinking', this.#work ?? {})` while busy, else the rest state. Used by §1.2's three places.
- **halves.js `state` getter (:465-471):** Kokoro working behind a Koe at rest returns Koe's own label with Kokoro's work: `{ name: 'thinking', label: s.label, work: k.work ?? t\`Thinking…\`, over: s.name, ...(k.sending ? { sending: true } : {}), ...(k.rate ? { rate: k.rate } : {}) }`. `THINKING`, `SENDING` and `waiting()` (:92-106) go: Kokoro's own State carries the words (one set of sign words in every setup, Q6). Koe's own working states keep their own `work`. When Koe is busy and Kokoro works too, the sign shows Koe's work if Koe has one, else Kokoro's (`s.work ?? (this.kokoroWorking ? k.work : undefined)`), and its Stop stops both.
- **shownKey** (halves.js, "What the dock shows of a state"): adds `work`, so a change of the sign's words is told.
- **The 'halves' event** keeps `kokoroWorking` (it is in the event's shape; the sign no longer reads it). dock.js stops listening to it for the sign.
- **dock.js (:320-328):** the sign is drawn from `'state'`: its words `s.work ?? ''`, and it shows (removes `idle`) when `s.work` is set or `(s.over ?? s.name)` is one of opening, listening, hearing, ignoring or speaking, or annai's own voice speaks (`ctx.voice?.speaker.outLoud`, followed with `speaker.onSpeaking`, as shell.js:103-108 already does for the bar). Its Stop: `aria-label` "Stop Shiori", `onclick: () => ctx.agent.stop()`. No Stop while she waits for the user (her question card, "Your turn"), asleep or offline. The comment at :39-40 and :226-227 says the new rule.
- **shiori.css (:160-162):** the sign's `.btn` at `min-height: 44px; min-width: 64px`; the chip `max-width: calc(100vw - 64px - 40px)`, `overflow: hidden; text-overflow: ellipsis` (the pictures' three rules: copy them from `.superpowers/tap-mockups/mock.mjs`). Body padding (:95) "dock height plus 52 px": measure the 44 px pill against it in the e2e (§8); raise to 64 px if the end of the page hides under it. The no-dock rules (:351-352) keep `.halves-sign:not(.idle)`: the sign shows alone off a trip's screens whenever it shows on one (a Stop must be reachable wherever she works).

**Nothing simpler found.** A tap that keeps today's branches and only adds a button would leave "a tap stops her" in place, against the pick. A `work` field computed at the source is the one new part, and principle 10 asks for it (plugins' docks and annai's dock must agree on the sign).

## 2. Every state, after the build

"Same" = as today. **Bold** = changes. Under her / sign. Functions: loop.js unless named.

### One Shiori (`Agent.tap()`, `Agent.stop()`)

| State | Tap | Stop | Under her / sign |
|---|---|---|---|
| Asleep | Same: listens ("One moment…", "Listening", 8 s), voice held on with voice off (Halves.tap), box with no voice | none | Tap to talk / no sign |
| Opening (a tap's) | **Nothing new** (`tap`: `#tapping` set) | closes it as it opens (`stop`: `#tapping = null`; `#tapListen`'s own check closes it) | One moment… / **Stop alone** |
| Listening, Hearing you | **Keeps listening, a fresh 8 s** (`#tapListen` claims the ear) | closes the microphone (words being said become a segment; dictation aborts); ends her turn if one runs, except a tap's listening for her question, whose wait stays (`stop`: `own`) | Same / **Stop alone** |
| Sending… | **Listens; her turn goes on** (`#tapListen` busy path) | ends her turn (`interrupt`) | **Tap to talk** (Listening once the microphone is open) / **"Sending… [Stop]"** |
| Thinking (and gathering) | **Listens; her turn goes on**; a gathering turn waits for the line (`#gatherNow`) | ends her turn, held reminders on silent cards (`interrupt`, `#stopGathered`) | **Tap to talk** → **Listening** / **"Thinking… [Stop]"** |
| Waiting N s | as Thinking | as Thinking (U314: "Stop still ends it") | **Tap to talk** / **"Waiting 44 s [Stop]"** |
| Speaking | Same: cuts her voice, her turn goes on, listens | **silences her and ends her turn, no microphone** | Tap to interrupt / **Stop alone** |
| Working (away) | **Listens while she works** | ends her turn | **Tap to talk** / **"Working on … [Stop]"** (ellipsis) |
| Her question card; Your turn | Same | none | Same / no sign |
| Offline | Same | none (nothing runs) | Same / no sign |
| annai's own voice | Same: silences it, listens | **silences it, no microphone; the reminder stays on its card** | Tap to talk / **Stop alone** |

### Koe · Chat with Kokoro (`Halves.tap()` → Koe's `Agent.tap()`; `Halves.stop()`)

| State | Tap | Stop | Under her / sign |
|---|---|---|---|
| Koe's own states | as one Shiori, on Koe | **stops Koe (as one Shiori) and Kokoro** | as one Shiori |
| Kokoro working, Koe at rest | Same: talks to Koe | **stops all of her** (was Kokoro alone) | **Tap to talk / Kokoro's own words, "Thinking…" (or Sending…, Waiting N s, Working on …) [Stop]** |
| Kokoro working, Koe busy | as Koe's state | **all of her** | Koe's words / Koe's work, else Kokoro's, with Stop |
| A tap after a refused Live open, Koe · Chat at work | **listens** (`#liveTapFailed` no longer asks `#idle`) | as above | – |

### Koe · Live (`Live.tap()`, `Live.stop()`)

| State | Tap | Stop | Under her / sign |
|---|---|---|---|
| Asleep | Same | none | Tap to talk / no sign |
| Connecting, a tap's | **Nothing new** | closes the session | One moment… / **Stop alone** |
| Connecting, opened by herself | **Listens** (was the Deferred entry) | **closes it; what it opened for shows on a silent card (U160)** | **Tap to talk / "Thinking… [Stop]"** |
| Listening, Hearing you | **Nothing new** | closes the session (microphone goes, music back) | Same / **Stop alone** |
| Ignoring | Same (the next sound is a turn) | closes the session | Ignoring sound · tap to talk / **Stop alone** |
| Thinking (her turn being made; more due after a call) | Same: cuts her and listens | **closes the session, no microphone** | **Tap to talk / "Thinking… [Stop]"** |
| Thinking (answer owed, note queued, urgent note not begun) | **Listens** (opens the microphone) | **closes; an urgent note not begun stands on a silent card** | **Tap to talk / "Thinking… [Stop]"** |
| Speaking | Same: cuts her and listens | **silences her, closes the session, no microphone** | Tap to interrupt / **Stop alone** |
| Kokoro working | Same | **all of her** | **Tap to talk / Kokoro's words [Stop]** |
| Offline | Same | none | Same |
| annai's own voice | Same (released first) | **released, no microphone** | – / **Stop alone** |

## 3. What "joins her turn" means in the code

A tap while she works opens a tap's microphone (`#tapListen`, busy path). The line it hears is a tapped line: `#route` (:4278-4284) never gates it, makes the microphone the turn's (`#turnsEar`), queues it as a `heard` wake (`#push`) and calls `#drain`, which returns at once while she is busy. Then:

- **Thinking, Sending…, Waiting N s, Working on (an away task):** the running turn takes it at its next step: after the call under way returns and that reply's tools have run, `#steps` takes the queue (:2976-2986, `join(more)`), and her next call reads it. If that reply ends the turn instead (a sleep, a reply with no calls), `#drain`'s loop (:1740) starts the next turn with it at once. **Same turn, or the next one as soon as this one ends.** The call under way is not cut: a reply already being made is still said, and the line is answered after it. A rate wait (Waiting N s) or an upload finishes first; Stop still ends them.
- **Gathering** (a turn of theirs not started yet): the line joins it before it starts (`#gatherNow` holds while `#speaking`).
- **Koe · Chat, Koe's own turn:** the same, on Koe's loop. **Kokoro working, Koe at rest:** the tap goes to Koe, who is free: Koe answers at once and may tell Kokoro (as today; no change).
- **The dock meanwhile:** "One moment…" then "Listening" under her (her listening look), "Hearing you" while they speak, the sign keeping "Thinking… [Stop]" (or her other work words); once the line is heard, "Tap to talk" with her work look again (`#rework`).
- **The microphone's end while she works:** today a tap's microphone during her turn has no end of its own until the turn ends (`#tapListen` :4457, `#armEar`'s busy guard), then 8 s (`#rest`). Under Q5 a tap during a minutes-long away task would hold the microphone, and the music down, for all of it. **Call:** a tap's microphone while she works gets its own 8 s, as every other tap (§1.2); once a line is heard it is the turn's, as today, and closes at the turn's end or becomes the after-window.

Where the honest answer differs: **the line waits for the call under way.** A reply that was being made when they spoke is still said, then the line is answered. That is what "joins her turn" can mean without cutting her work (cutting the call is the U493 option the user did not pick). No question needed; it goes in the spec (§10.4) and README in these words. One edge: the line said while her reply is already streaming and she then speaks — a tap on her while she speaks cuts her, as today.

## 4. Stop's effects, one by one

- **Held reminders (U160):** `interrupt()` → `#halt` → the turn's end shows owed reminders silently (:3010-3017); a gathering turn's go through `#stopGathered` → `remindDropped` (silent). Unchanged code, now reached from Stop.
- **Her question card:** stands. A Stop while a tap's microphone listens for its answer closes the microphone only (`own`, as today's tap). With no microphone, there is no sign at "Waiting for your OK" / "Your turn".
- **A reminder annai is saying:** `Agent.stop()` stops the speaker and the utterances; the reminder stays on its card (its card is shown before it is said). In Live, `this.c.release()`.
- **The music:** Stop opens no microphone (no `#tapListen`, no `open('tap', { mic: true })`), and `#closeEar` returns the session to playback (:4181).
- **A Live session:** closed (`close('tap')`); an urgent note not begun, or what a self-opened connect was opened for, on a silent card (`c.left(…, true)`).
- **Kokoro's turn, and Koe told:** `Halves.stop()` runs `stopKokoro`'s body (its held stop, its queue dropped with `stopDropped`). Koe being told "Kokoro was stopped": builder question B1.
- **An upload in flight:** `#halt` aborts the turn's signal; the send's own off clears `#up` (loop.js :523: "Each send ends with its own off"). A photo kept in the conversation stays kept (addFiles writes before the send).
- **A rate-limit wait (U314):** the wait runs under the turn's abort signal; Stop ends it as the tap did.
- **Prepare this day** (plan-ahead-4 §2.2, §4.2): its turn is an away turn; Stop ends it as the tap did (`interrupt`). The builder rewrites those two sections' "a tap on her stops it" to "Stop stops it", and their note that they change with this build goes.
- **The turn-end record** (2026-11-14-turn-end-record): `interrupt()` sets `#userStop`, so `#steps` writes the same quiet `stopped` error (:3019) and no `turn.end` (cut, :2970), exactly as a tap's stop did. A test pins it (§8).

## 5. The plugin API

src/ui/slots.js:51 (`tap: () => tapShiori(ctx)`), docs/plugins.md :178.

- **`ui.shiori.tap()`**: returns `'cut'`, `'listening'` or `'typing'` (or the promise of one while a new conversation is made). `'stopped'` is never returned again; the docs say it was returned before 2026-12 and a plugin may keep a branch for it (an output that stops coming breaks nothing that reads it: no shim needed).
- **`ui.shiori.stop()`** (new): the dock's Stop: it stops all of her (her voice and annai's, her turn, Kokoro's turn, a microphone, a Live session) and opens nothing; returns nothing. With nothing running it does nothing. slots.js: `stop: () => ctx.agent?.stop?.()`.
- **`state().work`** (new): the sign's words while her turn works ("Thinking…", "Sending…", "Waiting 44 s", "Working on …"), absent otherwise; `label` is the words under her. The data behind `work` stays in the existing fields (`detail`, `sending`, `rate`), so a plugin that makes its own words still can. `name` stays the look; while a tap listens during her work, `name` is `'listening'` (or `'hearing'`) and `work` says the work.
- **Changed meaning:** `label` no longer says "tap to stop"; with `sending` or `rate` set, the label is the tap's words and the seconds or "Sending…" are in `work` (docs/plugins.md's long sentence about `sending`/`rate` is rewritten to say so).
- Read before building (RULES, APIs): `/mnt/optane/work/agent-rules/LESSONS.md` and docs/lessons.md in full (this plan's author read them by search only, under a usage stop: see Calls to confirm). Lines it checked against: LESSONS "One field, one meaning: a value and its label … are each two fields" (`work` is a label; its values stay in their fields); docs/lessons.md 2026-10-26 "modules pass data, and words are made at display" (the State already carries `label` as words made in the loop; `work` follows that existing shape rather than adding a second way).

**docs/lessons-full.md entry** (the builder adds it under the build's date):

> ### 2026-12-16 annai: a tap on Shiori always talks; Stop is its own call
> **What changed:** `ui.shiori.tap()` no longer stops her: it never returns `'stopped'`. A new `ui.shiori.stop()` stops all of her, and her state gains `work`, the sign's words beside the Stop. `label` lost its "tap to stop".
> **Why we had to:** the user's pick of 2026-11-30, "Tap always talks", and of 2026-12-16 (U493), "She keeps working and listens": a tap means "I want to talk"; Stop is its own button, which never opens the microphone, so the music plays on.
> **Why the original design was wrong:** one control carried two opposite wishes, told apart by her state: the same tap stopped her while she worked and woke her while she slept. In a car the user could not tell which they would get, and stopping her took the microphone (and the music) with it. The label carried both what she did and what a tap would do, so no field said her work alone.
> **Lesson:** give each wish its own control and its own call, and keep what she is doing apart from what a control will do: one field for each.

**docs/lessons.md line:**

> - **2026-12-16 annai: a tap on Shiori always talks; Stop is its own call**: one control, one wish: a control whose meaning depends on the state it finds is two controls; split them, and keep the state's words apart from the control's.

## 6. Approved words that rest on "a tap stops her"

Searched docs/limitations.md and README.md for tap + stop/cut/end/close and "tap to stop". **Read and decided:**

| Entry (line) | Untrue after the build? | New words |
|---|---|---|
| `### A second tap while a tap's microphone is opening, with her question waiting, closes the microphone and nothing listens` (:1043, known limitation) | Yes: the second tap does nothing new (Q3 a) | **Remove** (its behaviour is gone) |
| `### While a session Live opened by itself still connects, a tap listens instead of stopping her` (:2178, deferred) | Yes: listening is right; Stop closes it, with the silent card | **Remove** (closed by this build, as its "Revisit when" says) |
| `### With OpenAI Realtime, a tap while her reply is still being made with no sound yet cancels nothing there` (:2071) | No: the tap's cut is unchanged. Stop closes the session, so after Stop nothing of that reply plays | **Stays**; one clause added: "The Stop closes the session, so nothing of it is heard after a Stop." (the builder checks that a close drops a reply still being made: Builder question B3) |
| README :80 "tap her while she speaks to cut her off" | No (the cut stays) | Add after it: "tap her while she thinks or works and she listens, and what you say joins her turn; Stop, beside her work above the bar, stops her without opening the microphone." |

**Matched by the search, not yet read whole** (the plan's author stopped at a usage limit; the builder reads each, and changes words only as far as the behaviour changes): limitations.md :1008, :1036, :1071, :1120, :1370, :1411, :1439, :2037, :2058, :2084, :2104, :2219, :2330, :2372, :261, :303, :373, :387, :394, :401, :514, :534, :555, :638, :666, :708 (several match "stop" as a place, :430-:444, :631, and are not about the tap). Each entry whose words say a tap stops her turn or closes a listening becomes "Stop" where the Stop now does it, and each change is listed for chief in the build's Calls to confirm.

## 7. Words and translations

Follow docs/translating.md (rows an older version still uses stay until it is gone).

- **Changed:** `LABELS.thinking` "Thinking · tap to stop" → "Tap to talk" (reuses the existing "Tap to talk" row); `LABELS.sending` "Sending… · tap to stop" and `rateLabel`'s "Waiting {0} s · tap to stop" go from the label.
- **Sign words (Q7 a):** "Thinking…" (new string; ja 考え中…, zh-Hans 思考中…, zh-Hant 思考中…: translators set them), "Sending…" (exists: halves.js SENDING), "Waiting {0} s" (exists: halves.js `waiting`), "Working on {0}" and "Working on tidying up the conversation" (exist, move to `work`).
- **Removed:** "Thinking · tap to stop", "Sending… · tap to stop", "Waiting {0} s · tap to stop", halves' "Thinking" stays [Plan check: the looks gallery names her thinking look with it, screens/shiori.js:20], "Kokoro is working", "Stop Kokoro" (check each with grep before removing its l10n rows; keep rows an older cached version still shows, per translating.md).
- **Added:** "Stop Shiori" (the Stop's accessible name), "Thinking…".
- **src/ui/updates.js:190:** "Tap her to stop her now." → "Press Stop beside her work to stop her now." (new string).
- **src/ui/screens/shiori.js:20** (the looks gallery): its rows name the look and the dock's words; the thinking and working rows show "Tap to talk" under her, as the dock does now (check what each row displays; `phone-fit.spec.js:136-148` pins it).
- **Spec §16.3's labels table** follows these words.

## 8. Tests

- **Unit, 20 files, 57 asserts** of a tap returning `'stopped'` (`grep -rlE "tap\([^)]*\)[^;]*'stopped'|'stopped'[^;]*tap\(" test/unit`): agent-loop, agent-gather, agent-voice, halves-live, halves-voice, live-away-card, live-drive3-hear, live-flight-tap, live-handshake, live-koe, live-recap-cut, live-recap-drop, live-reconnect-micless, live-reconnect-tap, live-rest, live-tap-micless, read-trip, remind-held, voice-browser-mic, wake-lock. Each: where the test is about what a stop does (a turn ended, a session closed, a card shown), the tap becomes `stop()` and the asserts stay; where it is about what a tap does in that state, it asserts the new result (`'listening'`, her turn going on).
- **New unit tests, every outcome forced:** for each row of §2's tables, `tap()`'s result and effect, and `stop()`'s effect; a line said through a tap while she thinks joins at her next step (the queued wake is in her next call's request), and as the next turn when her reply ends the turn; the tap's 8 s while she works ends the microphone and the dock goes back to her work; `stop()` writes the quiet `stopped` error and no `turn.end`, as the tap's stop did; held reminders shown silently on Stop; `Halves.stop()` stops Koe, Kokoro and a Live session; a self-opened Live connect stopped shows its note on a silent card; `#liveTapFailed` with Koe · Chat at work listens; the `work` field and `label` for each work kind, in one Shiori and over a Koe at rest.
- **E2E words that change:** shiori.spec.js (449, 489, 611, 688, 699, 721, 736, 762), plan-ahead.spec.js (627, 835, 1006, 1013), koe.spec.js (74, 109-119, 134-135, 227-229), koe-voice.spec.js:57, home-shell.spec.js:123-128, conversation-lines.spec.js:401-470, phone-fit.spec.js:136-148.
- **E2E taps that stop today and press Stop:** plan-ahead.spec.js:628, take-up.spec.js:104 and :184, turn-end.spec.js:497, koe-modes.spec.js:82, and those in live-koe.spec.js and voice-talk.spec.js (the builder greps them).
- **New e2e:** the sign with its 44 px Stop, from 280 to 390 px wide, with "Working on" + a long task cut by an ellipsis inside the screen, nothing in the bar moving, and the end of the conversation readable above it (extend conversation-lines.spec.js:434's sweep).
- **Real run:** yes, before the second review round (RULES 12): on a phone (or the device kit), voice on, a tap while she works an away task and while she thinks: the microphone opens, the line said joins her turn, her answer covers it; Stop during speech leaves the music playing. It measures what a model does with a line joined mid-turn (does she answer it, or finish the old one and drop it) — the one outcome code can't force.

## 9. Docs

- Spec 2026-10-15-annai-design.md: §6.7 (a tap's stop → the Stop), §10.4 (a tap always listens; joins her turn as §3 says; the tap's 8 s while she works), §10.8's closing bullet ("the dock says 'Thinking · tap to stop'" → the sign), §16.2 (the sign is general; "Stop, which ends Kokoro's turn alone" → one Stop for all of her; "so she can be stopped"), §16.3's labels table (§7).
- plan-ahead-4 spec §2.2 and §4.2: "a tap stops it" → "Stop stops it"; their "changes with the tap build" notes go.
- README :80 (§6). docs/plugins.md :178 (§5). docs/limitations.md (§6). docs/lessons.md and lessons-full.md (§5).
- src comments that say a tap stops her: dock.js :39-40, :226-227, :320; loop.js `tap()` :4365-4370, `interrupt()` :1596; live.js `tap()` :907-911; media-keys.js:5-6 ("stop her, listen, or stop listening" → "talk"); shell.js :99; halves.js :93-95.

## 10. Size

Code moves more than it grows: three stop branches out of `tap()`s into `stop()`s (about level), three tap branches go (−), `work` and `#rework` in loop.js (+~0.4 KiB), the halves getter simpler (THINKING, SENDING, `waiting` go: −~0.3 KiB), dock.js's sign from the state (about level), three CSS rules (+~0.2 KiB), l10n rows (+/−). **Estimate: +0.2 to +0.6 KiB** before compression; `npm run check` measures it.

## 11. One build

One branch. The parts don't ship apart: a tap that stops nothing needs the Stop in the same release, and the Stop needs the tap's stop branches it is made of. About 6 source files, l10n, 20 unit files, ~10 e2e specs, 5 docs. If the review rounds show it is too big, the one seam is **Live** (live.js `tap()`/`stop()` and its unit tests) after one Shiori and Koe · Chat; but a release with Live still stopping on a tap would show two rules at once, so it ships only together.

## Calls to confirm

- **A tap's microphone while she works gets its own 8 s** (§3), where today it stays open until her turn ends: so an away task doesn't hold the microphone and the music down for minutes. Goes past the settled calls.
- **"One moment…" under her while a tap's microphone opens during her work** (§1.2), where today the dock keeps Thinking.
- **The line waits for the call under way** (§3): "joins her turn" is at her next step, or the next turn; nothing is cut.
- **`work` is words**, like `label`, with its data in the existing `detail`/`sending`/`rate` (§5); `'stopped'` is dropped from `tap()`'s results with no shim.
- **Stop's sign shows off a trip's screens too** whenever it shows on one (§1.3).
- **The close reason stays `'tap'`** inside live.js for the Stop (§1.1).
- **The plan's author read LESSONS.md and docs/lessons.md by search, not in full, and §6's long list by grep only**, because the session reached a usage stop: the builder reads both lessons files in full before the API change, and reads each entry in §6's second list.
- **The pictures:** her thinking look with "Tap to talk" under her (as drawn), her listening look while a tap listens during her work.

## Questions a builder would have

- **B1. Is Koe told "Kokoro was stopped" after a Stop of all of her?** Today `stopKokoro` wakes Koe with that note (halves.js :1313-1315), and Koe's model may then speak: after a Stop the user meant as silence. (a) **Recommended:** the note is queued for Koe's next turn (enqueued without a turn of its own), so Koe knows and nothing speaks; (b) as today, Koe wakes on it and may say something; (c) Koe isn't told, and the user's next line releases the hold. This touches the user's "it stops her without opening the microphone, so the card stands and your music plays on" (2026-11-30): (b) can break it.
- **B2. Annai's own voice saying a reminder while she sleeps: does the Stop show?** The plan says yes (the dock reads `speaker.outLoud`, as shell.js does). Check the speaker's events reach the dock on every platform voice.
- **B3. Does `close('tap')` on OpenAI Realtime cancel a reply still being made?** If a close leaves the provider making it (billed, unheard), the entry at :2071 keeps its words and gains nothing; check against the provider kit.
- **B4.** `#idle()` in halves.js has one caller (:1134, checked 2026-12-17): it goes with that check.
- **B5.** plus.js `newConversation` (:59-63): the `listening` check ("a tap on one listening … stops it") goes, since a tap now keeps listening; keep the `here` check if it serves anything else.

## Plan check (2026-12-17)

A fresh check of this plan against main (src and test as at af1533c9d), with RULES.md, LESSONS.md, docs/lessons.md, the plan brief and the mock-ups report read whole. All eight headings are filled. "R1"-"R6" are route findings (§1 of this check); "B6"-"B8" are calls for the main session (§8 of this check).

### 1. The goal and the route

**Verdict: the route reaches the goal, and it is close to the simplest the code allows.** Every Stop the plan needs is a branch that exists today, moved. The tap falls through to `#tapListen`, whose busy path (loop.js :4457) and open-ear claim (:4107-4110) already exist. `work` is the only new field, and it lets three Halves constants go (THINKING, SENDING, `waiting`, halves.js :92-106). I found no route with fewer parts. Six findings change what gets built:

- **R1. `stopKokoro` can't go: it has two more callers.** Besides the dock (dock.js:324), Undo calls it (screens/talk.js:181, `settled()`: "Undo tapped while she works stops her turn first and waits for it"), and so does Erase (screens/settings.js:195). Ten unit files call it too. Both screens call it as `agent.stopKokoro?.()`. If it goes, Undo stops nothing and then waits on `idle()` (:182) for her whole turn. With an away task that can be minutes, and no type check catches it. **Simpler route:** keep `stopKokoro()` exactly as it is, as Kokoro's own stop for Undo and Erase, and build `Halves.stop()` as three calls: `if (this.sessionOpen) this.live.stop(); this.talking.stop(); this.stopKokoro();`. `talking` is Koe in Koe · Chat and Kokoro otherwise, so this one call stops the voice and microphone of whichever half talks. Kokoro is then interrupted a second time, which does nothing new: `interrupt()` and `#halt()` (:1597-1602, :1664-1672) only set flags, abort an already aborted controller and resolve a cleared pending. This needs no copy of `stopKokoro`'s body. B1's change (the note waits) then lives in `stopKokoro`, so Undo gets it too. That is right: Undo is not a wish to hear Koe either.
- **R2. The 8 s ends only a microphone in which nothing was said** (Call 1, see §6 of this check). A line heard in it makes it the turn's (`#route` :4280, `#turnsEar` :4486-4490 sets `by: 0`). It then stays open until her turn ends, and with an away task (the `task` tool, self-tools.js :48-86) that is minutes.
- **R3. Koe's "Your turn" comes back while Kokoro works.** The plan's getter returns `label: s.label` for a Koe that rests *or waits for the user's turn* (`s.name === 'waiting' && s.wait === 'wait'`, halves.js :467). Today THINKING's label stands over Koe's "Your turn", and the plan would show it again under her. This is against the user's words of 2026-11-16 (halves.js :92-94: "when kokoro is thinking and koe is ready, it currently says your turn. maybe that is confusing? maybe put thinking") and lessons 2026-11-16 "The dock says Thinking while Kokoro works". **Fix:** `label: LABELS.thinking` ("Tap to talk"), the same words one Shiori shows while she thinks. For a sleeping Koe this is the same text the plan gives.
- **R4. Kokoro's work words have to reach the sign from every state of Koe's,** not only a busy Koe's. The getter returns Koe's own state early for anything but sleeping and "Your turn" (:467). If the user taps Koe while Kokoro works (Koe listening, not busy), the plan's sign would then show Stop alone and lose "Thinking…", where today "Kokoro is working [Stop]" stays. **Fix:** in every return of the getter, `work: s.work ?? (this.kokoroWorking ? k.work ?? t\`Thinking…\` : undefined)`. With Live (`s = this.live.view`) this matters too.
- **R5. Two redraws, and the State's `sending` and `rate`, are keyed on the shown name.** `#sendingNow` (:3817) and the wait event (:3841) redraw only while `state.name === 'thinking'`, and `#setState` sets `sending`/`rate` only for `name === 'thinking'` (:778-779). Under the plan, a tap that listens during her work shows 'listening', so "Sending…" and "Waiting 44 s" would stay in the sign after the send or the wait ends, and `sending`/`rate` would vanish from the State while the send or the wait still runs. **Fix:** key all four on the kept work (`#work` while busy), not on the shown name. This also decides an API sentence (§4 of this check).
- **R6. B1 (a), the note waiting for Koe's next turn, has no path in the code today.** `Channel.send` (halves.js :134-146) writes the note and then delivers it. In Koe · Chat that is `koe.enqueue`, which drains and starts a turn (loop.js :1423-1427); with Koe live it is `live.note(…, 'append')`. Writing the note without delivering it is enough for (a), with no new state: Koe reads Kokoro's logged events (`koe.observe`, halves.js :317), its context holds `note` lines (transcript.js :49), and `calling` (:357) already clears `#stopped.on` once a call of Koe's has seen the note. So the builder adds a "write, don't deliver" option to that one call (or calls `this.channel.log.kokoro(…)` directly), and nothing else.

**Parts that can go:**
- In `Agent.stop()`, the `|| this.#gathering` term: `#busy` is already true while a turn gathers (`#drain` sets it at :1733, before `#gather()` at :1747).
- In plus.js `newConversation`, both `listening` and `here` (B5, §7 of this check).

### 2. Code claims

I checked every file:line the plan gives against main (src and test unchanged since af1533c9d). Most hold: `tap()` :4372-4414 and its branches, `interrupt()` :1597, `#setState` :777, `#rest` :1774, `#armEar` :4469-4480, `#speechStopped` :4342-4349, `#route`'s tapped branch :4278-4284, `#steps`' queue join :2976-2986, `#drain`'s loop :1740, the turn-end record :3012-3019, the halves getter :465-471, THINKING/SENDING/`waiting` :92-106, `stopKokoro` :1298 and its note :1313-1315, live.js `view` :393-399, `close('tap')` :794 and :821, dock.js :39-40, :226-227, :320-328, shiori.css :95, :160-162, :351-352, slots.js:51, plus.js :59-63, updates.js:190, media-keys.js:6, shell.js :99-108, and every e2e line in §8 that I opened.

**Corrected in place** (marked "[Plan check: …]" where the text says more than a number):
- §1.1: "`stopKokoro` goes (its one caller is dock.js:324)". Its callers are dock.js:324, screens/talk.js:181 (Undo) and screens/settings.js:195 (Erase). **This changes the route:** see R1.
- §1.2: `#liveTapFailed()` is at :1122, not :1132 (its check is at :1134). "`#idle()` … (grep: only :1132 today)" is now :1134, which agrees with B4.
- §1.2: live.js `tap()` runs :912-947 (not -950), and its stop branch is :932-941 (not :931).
- §7: halves' "Thinking" stays. The looks gallery names her thinking look with it (screens/shiori.js:20), so its l10n row stays.

**Claims that hold only in part** (each changes a builder's step, not the route):
- **§1.2, "on an open ear claims it for the tap":** only an 'after' window becomes the tap's (`#openEarNow` :4109). A turn's ear (owner 'turn': her listening for her question, or a line a tap heard while she works, after `#turnsEar`) gets `tap: true` and stays the turn's. A guard keyed on `ear.owner === 'tap'` (the plan's `#armEar` change) therefore never ends it: see R2 and §6.
- **§1.2, "a gathering turn waits for the line" (`#gatherNow`):** the gather holds only while they are speaking or typing (:1095; halves.js `#hold` for Kokoro). Between the tap and their first word (the microphone opening, "One moment…") its quiet time can run out and the turn starts. The line then joins at her next step, as in Thinking. Nothing is lost, but the line doesn't always join before the turn starts.
- **§2, "Her question card; Your turn | Stop: none":** while she listens for her own question's answer (voice on, its 8 s), the dock says "Listening" (`#listenFor` :4055), so the sign shows Stop alone. Stop there ends her turn and her question (`own` is false: not a tap's listening), as today's tap does in that state. This is consistent with "the stop moves to the button", but the table row says otherwise. Builder: test it as a Stop row.
- **§8, "20 unit files with 57 asserts":** that is what the plan's own grep counts (I get the same 20 files and 57 lines). It is a lower bound. Tests that tap to stop without asserting the result are missed (e.g. live-koe-review.test.js:97, live-drive3-hear.test.js:84), as are asserts on a later line (agent-voice.test.js:1042/1062, already in a listed file) and the ten unit files that call `stopKokoro` (which stays under R1). The builder runs the whole unit suite after the change and takes each failure down the ladder.
- **§1.3, `work` "while `this.#busy && !this.#pending`":** see R5. The two redraws and `sending`/`rate` key on the shown name today and must move to the kept work.
- **§3, "the call under way":** for "Working on …" that is the `task` tool call itself (self-tools.js :48-86: a helper loop of up to TASK_STEPS calls on the utility model), so a line said there waits for the whole task, not one model call. §3's words cover it ("after the call under way returns and that reply's tools have run"), but the spec and README sentence should say it plainly: during a task, she answers when the task is done.

### 3. The user's words

**What the plan meets:**
- "Touching her always wake she up": every state but speaking falls to `#tapListen`. A tap while she speaks cuts her voice and listens. In Live, nothing new happens while she already listens.
- "The stop button next to the working will stop her": the sign over the bar, with Stop.
- The dock they saw: `Thinking…  [Stop]   (Shiori: tap to talk)` is LABELS.thinking = "Tap to talk", with `work` in the sign.
- "It stops her without opening the microphone": no Stop path calls `#tapListen` or `open('tap', { mic: true })`. With B1 (a), Koe isn't woken either.
- "The card stands": held reminders show on silent cards (interrupt and `remindDropped`; Live's `close('tap')` :811-816), and her question's wait stays under a tap's microphone (`own`).
- U493, "the microphone opens, what you say joins her turn, and only Stop ends her work": the busy path of `#tapListen`, and `#route`'s tapped branch queueing the line for her next step. The Live exception (a tap while her turn is made still cuts it: one audio stream) is the settled call.

**What it contradicts: one thing, R3.** Under the plan, "Your turn" (Koe's own wait) shows under her while Kokoro still works. The user's words of 2026-11-16, kept at halves.js :92-94: "when kokoro is thinking and koe is ready, it currently says your turn. maybe that is confusing? maybe put thinking". The fix is "Tap to talk" under her (LABELS.thinking) with Kokoro's words in the sign, as in the picture `koechat-kokoro-working-after`. This keeps their words, so it needs no question.

**Where the plan's words say more than the code does:**
- **"Your music plays on" holds with Keep my music playing on.** With the switch off, her voice has already paused the music on an iPhone, and Stop doesn't bring it back (spec §10.1, design.md :785: "a tap on Shiori listens, and stops it (it doesn't come back by itself)"; README :80). So §4's "The music" should say: Stop opens no microphone, so with Keep my music playing on the music plays on; with it off, what her voice paused stays paused, as today. This is the user's 2026-11-21 report, already stated in README :80. It is not new, and needs no new limitation.
- **The same for Call 1's reason** (§6 of this check): closing a tap's microphone after 8 s doesn't bring the music back either. What comes back is full-quality Bluetooth playback (`#closeEar` → `voice.session('playback')`, :4181).

**What the plan adds that the user never said** (each small, undoable, and the main session's call):
- The 8 s for a tap's microphone during her work (Call 1).
- "One moment…" during her work (Call 2).
- The Stop alone while annai's own voice says a reminder. This is the mock-ups report's proposal, an extension of Q2.
- `ui.shiori.stop()` and `state().work`.
- The update card's new words.
- The README sentence.

None of these changes what the traveller meets beyond the settled calls, except Call 1, where the traveller sees the microphone end while she still works. That is consistent with "A tap's listening has an end" (lessons 2026-11-12). **No question for the user.**

### 4. The lessons

I read both files whole: LESSONS.md, and docs/lessons.md in four parts. Below are the lessons that speak to a part the plan already has. None of them is a reason to add a part.

- **docs/lessons.md 2026-11-12 "A tap's listening has an end" (line 25): "Rules key on what is there now, not on who opened it or a flag one path clears."** This applies to the plan's `#armEar` change, which lets a tap's ear close while she works only when `ear.owner === 'tap'`. That keys on who opened the ear and misses a turn's ear a tap claimed (`#openEarNow` :4109 keeps 'turn'), which is R2. Key it on what is there now: an ear with its own `by` that no pending listens on (`!(p?.listening && p.ear === ear)`). Her question's listening keeps its own deadline. That is also the case §8 of this check raises: her `ask` during her work listens in the tap's open ear (`#listenFor` → `#openEar('turn')` returns at once, :4107-4110), so a guard that closes every tap-owned ear at its `by` would cut her question's listening short.
- **2026-11-18 "A tap's 8 s are held where they are armed" (line 98) and "One deadline per microphone, armed where speech ends" (line 101).** The plan puts the busy rule in `#armEar`, the one arm, and uses the ear's own `by`/`timer`. Both hold. R2's fix fits them: a line said while she works re-arms at the line's end, which `#heard` already does (:4204). No new timer is needed.
- **2026-11-04 "a watch, timer or limit counts from its own start … and resets only on its own firing" (line 25).** Under the plan, a busy tap's ear has its own `by` from the tap, and `#rest` (:1775) then sets it again to 8 s from her turn's end. `#rest` exists because such an ear had no `by` before. Leaving `#rest` as it is costs nothing and gives "8 s after her turn ends" (spec §10.4's present rule). Changing it would be one more condition. My recommendation is to leave it, and have §10.4's new words say both: 8 s from the tap, and again 8 s from her turn's end.
- **2026-11-18 "A key and a plugin's tap are the dock's tap" (line 104).** The dock's Stop and `ui.shiori.stop()` both call `Halves.stop()`, the control's own function, so this holds. Keep it so: if the dock's Stop ever does more than `ctx.agent.stop()`, put that in one function both call, as `tapShiori` is for the tap.
- **2026-11-16 "The dock says Thinking while Kokoro works" (line 72): "one part's 'your turn' while another still works says the opposite of what is true. Two readers of one fact ask the same question".** The plan breaks the first half (R3) and helps the second: today the sign reads the 'halves' event's `kokoroWorking` while the words read the state, and the plan moves the sign onto `state` alone. R4 keeps that one reader for Koe's every state.
- **2026-11-26 "The dock says Sending…" (line 139): "the state's name stays, and the new fact is a field beside it, so every reader of the name is unchanged".** The plan gives `name` a new value while she works ('listening' while a tap listens). The user asked for that look, so the name has to change. Under the lesson, the facts must then stay in their fields whatever the name: `detail` (away), `sending` and `rate` stay on the State while a tap listens (R5). docs/plugins.md's "`name` stays `'thinking'`" (said of `sending` and of `rate`) becomes "`name` is her look ('listening' while a tap listens during her work); `detail`, `sending` and `rate` say her work whatever the look".
- **LESSONS.md "One field, one meaning: a value and its label … are each two fields".** `work` is the label, and its value is in `detail`/`sending`/`rate` plus the presence of `work` itself (her turn works). That holds only with R5. Otherwise, while a tap listens, a plugin would have only the words to tell thinking from sending.
- **LESSONS.md "Pass data between modules and make sentences only where they are shown".** `work` is words made in the loop, as `label` already is. The plan follows the existing shape rather than add a second one, and the data stays in fields. That is acceptable: it is the plan's Call 4.
- **The strings an older version still uses** (docs/translating.md :50-55; docs/lessons.md 2026-12-12 "A row only a released version still says is the file's own state, `retired`"). That lesson and the `retired` state are for official plugins' rows. translating.md :52-55: "annai's own rows aren't retired: each annai build is installed with its own words … so an older annai needs no row a newer one drops", except in the window of the limitation it names ("A language picked between a release and the restart can show the new release's reworded words in English"). Every string this build drops is annai's own: "Thinking · tap to stop", "Sending… · tap to stop", "Waiting {0} s · tap to stop", "Kokoro is working", "Stop Kokoro", and "Working on …" if LABELS.away changes. So `npm run strings` drops their rows, and nothing is kept for an older version. The plan's §7 ("keep rows an older cached version still shows, per translating.md") reads the plugin rule onto annai's own rows. The builder drops them, and that known window is the only cost.
- **The turn-end record** (2026-11-14 "The loop logs when her turn ends", line 61; 2026-11-10 "What a Stop stopped … owe nothing on reopening", line 43). `Agent.stop()` goes through `interrupt()`, so `#userStop` gives the same quiet `stopped` error (:3019) and no `turn.end` (:2970). This holds; the plan's test pins it.
- **The 'halves' event.** `ui.shiori.on(kind, fn)` passes any kind to `ctx.agent.on` (slots.js :34-40), so a plugin can read 'halves' though the docs name only 'state' and 'event'. Keeping `kokoroWorking` in it, as the plan does, is right under "once a form is accepted, it stays accepted".

**The plan's lessons entry (§5) needs four corrections before the builder copies it:**
1. **Its format.** docs/lessons-full.md's entries are `## <date> <title>` with the bullets "- Changed (…):", "- Why we had to change:", "- Original design was wrong because:", "- Lesson:" (see its last entry, :1423). They are not `###` headings with bold labels. The newest docs/lessons.md lines also drop the "annai:" prefix.
2. **"Stopping her took the microphone (and the music) with it" is wrong for today's code.** A tap that stops her work opens nothing (`tap()` :4407-4410). What took the microphone was the other wish: silencing her while she spoke opened the microphone (:4380-4385), which stops the music. Talking to her while she worked first stopped her work. Suggested words: "one control carried two wishes, told apart by her state: a tap while she worked stopped her work, so talking to her cost what she was doing; a tap while she spoke silenced her and opened the microphone, so silencing her stopped the music. The user found it unclear ('ui interaction with shiori not very clear')." The user's own words replace "In a car the user could not tell which they would get", which no record I read says.
3. **"What changed"** also says that `name` is now her look while a tap listens during her work, and that `sending`/`rate` no longer mean `name` is 'thinking'. Both are API changes that readers of `name` meet.
4. **The docs/lessons.md line.** "a control whose meaning depends on the state it finds is two controls" is not true of the new tap either: it wakes, cuts or keeps listening by state. What it lost is a *wish* that depends on the state. Suggested line: "- **<build date> A tap on Shiori always talks; Stop is its own call**: the wish behind a control never depends on the state it finds: a press that means stop in one state and talk in another is two controls; split them, and keep the words for what she is doing apart from the words for what a control will do, each its own field."

### 5. The 26 limitation entries, and the plan's own four

I read each entry whole, from its `###` heading; line numbers are as at af1533c9d. "Untrue?" asks whether the build makes any of its words untrue. Where the words stay true but the Stop becomes one more way into the same case, I say "add the Stop", so the entry's list stays whole. Its meaning does not change.

| Line | Entry | Untrue? | New words |
|---|---|---|---|
| :261 | Voice off can carry into the next drive | No: "until that drive's stop or a tap": a tap still holds voice on (Halves.tap unchanged) | – |
| :303 | A turn cut by a failed open doesn't resume on its own | No: "a tap reopens it": a tap still listens | – |
| :373 | annai's card's question is answered by tap only | No: a tap still opens her microphone for 8 s; the card's own buttons are not Shiori's tap | – |
| :387 | On the phone's speaker, a word begun just before her voice is talked over | No: "A tap always cuts her": the speaking branch is unchanged | – |
| :394 | A tap on the card in the instant a line ends it is sent as a line | No: a tap on the card's buttons, not on Shiori | – |
| :401 | A reminder can be said while a microphone the user opened by a tap listens for annai's card | No. The build adds a way in (a tap while she works now opens a microphone for 8 s), and "a microphone the traveller opened by a tap" already covers it | – |
| :514 | A piece due before annai may play sound is shown on a silent card and not said later | No: "any tap in annai" unlocks sound; unchanged | – |
| :534 | A piece the voice began but couldn't finish is recorded as said | No. Add the Stop: it silences annai's voice as the tap does | "their tap stopping it" → "their tap or the Stop stopping it" |
| :555 | With Koe · Realtime, a piece that cuts her … leaves Gemini making the cut answer to its end | Yes, in a word: "for a tap's stop too". A tap no longer stops in Live; it cuts her (the 'cut' branch, unchanged), and the Stop closes the session | Revisit: "(then its plugin gets a `cut`, for a tap's cut too)" |
| :638 | An idea of Shiori's already handed to Koe as annai leaves the screen can be said later | Yes: "after a tap or her sleep closed the one it waited in". A tap closes no Live session now; the Stop does | "after the Stop or her sleep closed the one it waited in" |
| :666 | While annai says a piece, an item's end or a reminder over a Live session, the session hears nothing | No: "a tap on Shiori stops annai's voice": `live.tap()` still releases it first (:915). The user's approved words ("a tap already stops it") stay | – |
| :708 | A Live session open during a switch by tap keeps the old place until it closes | No: a tap on Go here instead, not on Shiori | – |
| :1008 | One note said across two of her turns, the second cut, is neither said whole nor shown | No: "speaks or taps in the second" (a tap's cut, unchanged). Its list of cut paths has "a close", which covers the Stop | – |
| :1036 | A microphone failure during a tapped question ends the question, though it still stands | No: a tap during her question still listens for its answer (the `p` branch of `#tapListen`, unchanged) | – |
| :1071 | After a tap, the next note waits 4 to 8 seconds, not about 2 | No: in Live a tap while she speaks still cuts her (`interrupt`), so the reply runs on at the provider as measured. After a Stop the session is closed and no next note comes in it | – |
| :1120 | Koe on a chat model can say her question over the user after they cut her line | No: "taps to cut her line": the speaking branch is unchanged | – |
| :1370 | A recorder that stops sending sound in the middle of a line keeps the microphone open (deferred) | Yes: "A tap closes it." A tap while "Hearing you" now keeps listening; the Stop (shown alone while she hears) closes it | "The Stop beside her closes it." |
| :1411 | A line said as another conversation is opened is let go | No: taps on another conversation, +, Remove or Open; "the next tap listens" holds | – |
| :1439 | A turn nobody started has no step limit of annai's | No: "they tap Stop" is now true with one Shiori too | – |
| :2037 | With Koe · Realtime, a recap Koe has just said can be told a second time … | No: "(not a tap)" still holds, as a tap's cut still lets go of the wake she was saying (`interrupt`, live.js :1000). §8 of this check asks whether it should | – |
| :2058 | A microphone start that never settles holds what waits for the live session (deferred) | Yes: "after the traveller tapped the session away during it". A tap while the microphone starts (`#input`) is now nothing new; the Stop closes | "after the traveller stopped the session (Stop) during it"; Why: "a tap's close leaves that wait to end by itself" → "the Stop's close leaves that wait to end by itself" |
| :2084 | A line sent to Koe's live voice … isn't sent again when the link, the provider or the model ends the session | Yes, two sentences. In "A provider's refusal at the open" (:2092): "The tap goes only to Koe · Chat or Shiori when it has nothing going on, as a tap on one that is listening, speaking or working would stop that." `#idle` goes, so the tap now goes whatever that half is doing. In "No card where the session closes any other way…" (:2098): "(their own tap, another conversation)": a tap closes no session now | :2092: "The tap then goes to Koe · Chat or Shiori whatever it is doing, as any tap does: it listens, and cuts her voice if she is speaking." :2098: "(their own Stop, another conversation)" |
| :2104 | A line sent to Koe's live voice gets a card, and no line is put back, when the page goes out of view … | Yes, two places. "Something else took the line first (their own tap, …)" (:2115): the close it meant is now the Stop's; a tap's cut may still take it. "or where their own tap closed first" (:2122) | :2115: "(their own tap or Stop, another conversation, …)"; :2122: "or where their own Stop closed first" |
| :2219 | With a server that sends nothing until its answer is ready, … says Sending… for the model's whole wait | Yes: "the dock says "Sending… · tap to stop"" twice, and "then Thinking". The words move to the sign | "the dock's sign says "Sending…", beside its Stop, from the moment …"; "every spoken line shows "Sending…" in the sign for the upload and the transcribing together"; "then "Thinking…"" (both places). U153's and U155's quoted option words in Approved stay |
| :2330 | A reminder can show on a silent card and be said by her too | No (still true). Add the Stop: `Agent.stop()` ends the turn through `interrupt`, and the turn's end shows what it owes silently (:3016), the same double | "when a tap or voice going off cuts" → "when a tap, the Stop or voice going off cuts"; "With Koe · Realtime a tap shows it" → "With Koe · Realtime a tap or the Stop shows it" (the Stop's close is today's tap close, U160) |
| :2372 | Chromium can lose a waiting service worker's skip-waiting … | No: "a tap starts it first" means the page's sound unlock, which every tap in the page tries, the Stop's too | – |

**The plan's own four:**
- **:1043, the second tap while a tap's microphone opens. Remove: I agree.** Under §1.2 a tap with `#tapping` set returns 'listening' and changes nothing, so the first tap's microphone opens and listens for the question. The behaviour the entry describes is gone.
- **:2178, a self-opened Live connect. Remove: I agree, on two conditions.** First, the build includes both parts its Why names: the term for a session she opened by herself that still connects (`this.state === 'opening' && !this.#readying`, its card silent, U160), and the look again at the mark in `#now`. Second, the progress row of the same name (docs/progress.md :198) closes in the same commit.
- **:2071, OpenAI Realtime. It stays: I agree. The clause needs B3's answer** (§7 of this check). annai sends no `response.cancel` at a close, and OpenAI's guide doesn't say what a close does to a reply still being made. Suggested clause: "The Stop closes the session: nothing more of that reply reaches annai, and the next session starts fresh, so nothing waits behind it; annai sends no cancel before the close, and whether OpenAI stops making the reply (and billing it) when the connection closes is not documented."
- **README :80, add a sentence: I agree.** One addition matches §2 of this check: "…and what you say joins her turn (she answers it after what she is doing; during a task, once the task is done)".

**Found by the last search and in neither list** (docs/limitations.md and README.md, for stop, cut, end, close, "tap to stop", "tap her"; hits about other taps, such as a conversation's row, Go here instead or a card's button, are left out):
- **README :100: untrue after the build.** It says: "If the phone's audio capture stops sending sound in the middle of what you say, … annai keeps the microphone open and says "Hearing you" until you tap". It pairs with :1370 → "… until you press Stop beside her".
- **README :97: still true; add the Stop.** It says: "when you tap her or turn voice off while she is saying a spoken line and still owes you a reminder". It pairs with :2330 → "when you tap her, press Stop or turn voice off …".
- **docs/limitations.md :2337 "On the classic voice, Kokoro's note in a line the traveller cut shows only as Koe's line": still true; add the Stop.** "The traveller taps her at "Good news." or turns voice off" → "taps her at "Good news.", presses Stop or turns voice off". By reading, Koe's `stop()` stops the speaker and ends the turn as the tap's cut does. Its last sentence, "With Koe · Realtime the same tap shows the note on a silent card", holds for the Stop only if `Live.stop()` cuts before it closes. As planned it only closes, and `close('tap')` keeps the note for the next session (live.js :770-771, :810). That is question B8 in §8 of this check.

### 6. The plan's Calls to confirm

The section has eight bullets; I checked each. None goes against the user's words. The first has a wrong reason and covers only half its case.

1. **A tap's microphone while she works gets its own 8 s. I agree, with a wrong reason corrected and a gap closed.**
   - **What today does.** A tap while she thinks or works opens no microphone: it stops her (`tap()` :4407-4410). The only tap that opens one during her turn is a tap while she speaks: `#tapListen`'s busy path returns before setting `by` (:4457), and `#armEar` doesn't close it while she is busy (:4476). At her turn's end, `#rest` gives it 8 s (:1775). If a line was said into it, `#turnsEar` makes it the turn's (:4280), and at the turn's end `#afterTurn` makes it the window after she spoke, or closes it (:4506-4508; with Keep my music playing on it always closes there, :4503-4505).
   - **What the music does meanwhile.** The tap's microphone uses play-and-record, which stops the music. On an iPhone the music does not come back by itself when the microphone closes (spec §10.1, design.md :785: "a tap on Shiori listens, and stops it (it doesn't come back by itself)"). What the close brings back is full-quality Bluetooth playback (`#closeEar` → `voice.session('playback')`, :4181).
   - **So the plan's reason ("so an away task doesn't hold the microphone and the music down for minutes") is wrong about the music:** the 8 s doesn't bring it back. The real gains:
     - no microphone open for minutes, with the car on its call-quality audio;
     - no gate call (the quick-decision model) for every sound in the car while she works;
     - the same end as every other tap's listening (lessons 2026-11-12 "A tap's listening has an end").
   - **The gap (R2).** The 8 s ends only a microphone in which nothing was said. Once a line is heard, `#turnsEar` sets `by: 0` and the microphone is the turn's until the task ends.
   - **Recommendation** (the main session's call, as Call 1 is): a line heard while she works keeps an end of its own, 8 s from the line's end. `#heard` already re-arms there (:4204). `#route`'s tapped branch sets `ear.by` after `#turnsEar` when `#busy`, and `#armEar`'s busy guard closes any ear whose `by` has passed and that no pending listens on (§4 of this check: keyed on what is there, not on the owner). At her turn's end, an ear still open is treated as today (the window after she spoke, or closed).
2. **"One moment…" under her while a tap's microphone opens during her work. I agree.** Under the new words, Thinking's label is "Tap to talk", and keeping it while the microphone opens would invite a second tap. "One moment…" is what every other tap shows while it opens (drive 3, D5), and a second tap there is "nothing new" (Q3). The plan's `#setState` remap (opening while `tapOpening`) keeps a 'thinking' call that lands during the open from writing over it. That remap is in the one door, which is right (lessons 2026-11-18, line 98).
3. **The line waits for the call under way. I agree.** The code joins queued wakes only between steps (`#steps` :2976-2986) or as the next turn (`#drain` :1740). Cutting the call is option (b) of U493, which the user did not pick. One addition, from §2 of this check: during a task, "the call under way" is the whole `task` tool (minutes), so the spec and README say she answers once the task is done.
4. **`work` is words, and `'stopped'` is dropped with no shim. I agree, with R5.** An output that stops coming breaks no reader, and the docs say when it stopped. The facts behind `work` must stay in `detail`/`sending`/`rate` while a tap listens (§4 of this check). `ui.shiori.stop()` is needed and not an extra: a plugin's own dock (plus.js :53: "a plugin's dock may have no openTyping") could otherwise not stop her at all once the tap stops stopping.
5. **Stop's sign shows off a trip's screens too. I agree, and it adds nothing new to see.** Off a trip's screens the whole dock already shows whenever her state (Koe's under `over`) isn't asleep or offline, or annai's voice speaks (shell.js :101-104). Every state in which the new sign shows is one of those, and :351-352 already shows the sign alone over a sleeping Koe while Kokoro works.
6. **The close reason stays `'tap'` inside live.js. I agree.** `why === 'tap'` is read at :785, :794, :811, :821 and in ASLEEP (:62), and the same word names a tap's open (ASKED :60, `open('tap')` :945). One visible trace of it: the Trace's `closed` line logs the reason (realtime/open.js :151, `why: asked || reason`), so a Stop's close shows there as "tap". That is acceptable, but the builder should know it, and the Trace's readers can be told in its description.
7. **The lessons files and §6's long list were read by search only.** This check has now read both lessons files and all 26 entries (§4 and §5 of this check), so this call is closed.
8. **The pictures: her thinking look with "Tap to talk" under her, and her listening look while a tap listens during her work. I agree.** These match `one-thinking-after` and `one-listening-while-thinking-after`.

### 7. Builder questions B2 to B5

- **B2. Does the Stop show while annai's own voice says a reminder while she sleeps? Yes, on every voice.**
  - `outLoud` is counted in `Speaker.begin` (speaker.js :211-226) for every utterance but a voice's Test, whatever plays it (the browser's voice, a provider's, a kept clip): they all go through the one Speaker. `onSpeaking` tells each change between none and some (:218).
  - Under Live, annai's own voice is the same Speaker (`#otherVoice` reads `voice.speaker.speaking`, live.js :452-454).
  - The Stop reaches it on every route:
    - in one Shiori and Koe · Chat, through `talking.stop()`'s speaker stop;
    - with Koe live and no session open, through Kokoro's `stop()`;
    - with a session open, through `live.stop()` → `c.release()` → each half's `release()`, which stops the speaker (loop.js :1473-1477).
  - Two notes for the builder:
    - (1) `outLoud` counts her own reply's utterances too, not only annai's. That is harmless: she is 'speaking' then and the sign shows anyway.
    - (2) The dock is made again (`dispose()`), so it reads `outLoud` as it is made, and keeps the off function `onSpeaking` returns in `offs`. shell.js never lets go of its listener; the dock must.
- **B3. Does `close('tap')` on OpenAI Realtime cancel a reply still being made? Not from annai's side, and OpenAI doesn't say.**
  - The protocol's `cut` sends `response.cancel` while a response is being made (plugins-official/openai-realtime/index.js :210-217). Only `interrupt()` calls it, and only while her voice sounds (live.js :1004). That is the :2071 entry.
  - A close calls the protocol's `close()`, which only clears its timers (:403-406), and then closes the socket with 1000 (core/realtime/open.js :300-306). No cancel is sent.
  - OpenAI's Realtime conversations guide (read 2026-12-17, no request to the API) describes `response.cancel` but says nothing of what closing the connection does to a response still being made, or to its billing.
  - What is certain: after a Stop nothing more of that reply reaches annai, and the next session starts fresh (ASLEEP drops the handle, live.js :853), so the traveller's next turn never waits behind it. The entry's traveller-facing harm ends at a Stop; whether the provider goes on making and billing it is unknown. Hence the clause in §5 of this check.
  - Sending the protocol's `cancel()` before closing would settle it. That is one call more, and not needed for anything the traveller meets: it belongs with the entry's own fix, at the OpenAI Realtime run.
- **B4. `#idle()` has one caller.** Confirmed: halves.js :1134, defined at :1143 (grep of src). It goes with that check.
  - Edge (no change proposed): with `#idle` gone, a tap whose Live open was refused goes to Koe · Chat after `#refresh()` (and any other open) has settled. If Koe · Chat has begun to speak by then, that late tap cuts her voice, as a tap while she speaks does. The tap meant "I want to talk", so that is the rule working.
- **B5. plus.js `newConversation`: the `listening` check goes, and `here` with it.** `here` (:60) is read only by `listening` (:62), and `openReadyDraft` (:25-31) opens the draft only when it isn't the target, so "opening it again would close its microphone" (the comment at :59) never happens here. :63 becomes `if (!ctx.voice?.on || ctx.agent.tap() === 'typing') ctx.dock?.openTyping?.();`, and the comment at :59 goes. A + while she listens or opens then gives a fresh 8 s, or nothing new, as any tap does. test/unit/plus.test.js's stand-in agent taps and logs it: check its expectations for a + on an open draft.

### 8. What a builder would still ask

**Three calls for the main session** (none is the user's: each is small, can be undone, and none drops or reverses their words). Recommendation first:
- **B6 (from R2): a line heard while she works.**
  - (a) **Recommended:** it keeps an end of its own, 8 s from the line's end. That is §6 of this check, Call 1. The microphone closes 8 s after the user stops talking, whatever she is doing.
  - (b) As the plan says: it becomes the turn's and stays open until her turn ends (minutes during a task).
- **B7: `Live.stop()` while she speaks or a turn of hers is being made.**
  - (a) **Recommended:** `this.interrupt()` first, then `close('tap')`. The note of Kokoro's she was saying then shows on a silent card now (live.js :998, as at a tap's cut today), and the Stop is the tap's cut without the microphone (Q2's "silences her and ends her turn without the microphone"). Then entry :2337's "With Koe · Realtime the same tap shows the note on a silent card" holds for the Stop too.
  - (b) `close('tap')` alone, as the plan says. A note cut mid-sound stays owed and is said again when the next session opens (live.js :770-771, :810, :821), which can be hours later (compare entry :638).
- **B8: the Halves Stop holds Kokoro even when Kokoro wasn't working.** `stopKokoro` sets `#stopHeld` unconditionally (halves.js :1299-1300). So a Stop that only silenced annai's voice saying a reminder, or closed Koe's microphone, would leave Koe's `tell_kokoro` refused with STOP_HELD ("the user stopped Kokoro … say you can't check that now") until the user's next line. A wake meanwhile (a watch, a reminder) then gets a Koe that can't ask Kokoro.
  - (a) **Recommended:** `Halves.stop()` calls `stopKokoro()` only `if (this.kokoro.busy)`. Busy counts a queued note of Koe's too (loop.js `busy`, :1687). That keeps the plan's own "with nothing running it does nothing".
  - (b) Always, as R1's three calls would do as written.

**Facts the builder needs that the plan leaves open** (answers from the code):
1. **The `#armEar` guard while she works.** Close an ear whose `by` has passed when no pending listens on it (`!(p?.listening && p.ear === ear)`); never key the guard on `owner === 'tap'` (§4 of this check). Her `ask` during her work listens in the tap's open ear (`#listenFor` → `#openEar('turn')` returns at once on an open ear, :4107-4110), and its own deadline must decide there.
2. **`#rest` (:1775)** stays as it is. It gives a tap's ear 8 s from her turn's end too. Spec §10.4's new words say both ends (§4 of this check).
3. **R5:** `#sendingNow` (:3817), the wait event (:3841) and `#setState`'s `up`/`rate` (:778-779) key on the kept work while busy, not on `state.name === 'thinking'`. `detail` stays on the State while a tap listens during an away task.
4. **R4:** every return of the halves getter carries Kokoro's work while `kokoroWorking`. **R3:** its label is `LABELS.thinking`, not Koe's "Your turn".
5. **LABELS.away** becomes the same "Tap to talk": the looks gallery draws `LABELS[state]` under each look (screens/shiori.js :31), and phone-fit.spec.js :136-148 pins it. Its "Working on …" row then goes, with the other dropped rows, under translating.md's rule for annai's own rows (§4 of this check: not `retired`).
6. **R6:** B1 (a) is one "write, don't deliver" call. With Koe live, the next session reads the conversation's last lines as it opens (entry :708's Why: "a live session reads the trip when it opens"). Check that a note-type line is among what it reads; if not, B1 (a) reaches Koe · Chat only, and Live keeps today's STOP_HELD reply as Koe's way of learning.
7. **live.js `interrupt()`'s comment, "a tap means stop, and nothing hands it on" (:1000).** Under the settled Live rule the tap's cut stays as it is (the wake she was saying is let go, entry :2037's "(not a tap)"), so only the reason changes: "the user cut her off". The same goes for spec §10.8's "a tap, her sleep and Start fresh let go of what went in with her, as they stop her" (design.md :916). For a close, that is now the Stop's.
8. **Spec sections the plan's §9 doesn't name:**
   - §9.6 (design.md :692: "Waiting 44 s · tap to stop");
   - §10.8 beyond its closing bullet: :916's "Closing" bullet holds several "a tap while it listens / still starting … closes" clauses that are now the Stop's, and :918's "A tap stops her while she sounds …", which is the Live cut, so "stops" becomes "cuts".
   - design.md :1415 (the device check: "that a tap stops it", the music) stays true.
9. **Tests:**
   - one for Undo while she works (it still stops her turn: R1);
   - one for a Stop that only silences annai's voice, leaving Kokoro free (B8);
   - one for "Your turn" not showing while Kokoro works (R3);
   - one for the sign keeping Kokoro's words while Koe listens (R4);
   - one for "Sending…" turning into "Thinking…" while a tap listens (R5);
   - one for B6 and one for B7, each outcome forced.

**Ready to build?** Yes, once the main session takes R1 (keep `stopKokoro`), R3 and B6 to B8, with the corrections above. I found no question for the user.

### The main session's calls on the check (2026-12-17)

Each is undoable and listed in the build's Calls to confirm; none drops or reverses the user's words.

- **R1 to R6 taken as the check gives them.** `stopKokoro` stays as it is (Undo and Erase call it; both verified in src); `Halves.stop()` is the three calls of R1, with B8 below. R3: "Tap to talk" under her while Kokoro works (the user's words of 2026-11-16). B1 (a) is built as R6 says; if a Live session doesn't read a note-type line as it opens, the builder says so and Live keeps today's STOP_HELD reply as Koe's way of learning.
- **B6: (a).** A line heard while she works keeps an end of its own, 8 s from the line's end; the `#armEar` guard keys on what is there (an ear past its `by` that no pending listens on), never on the owner. Why: "A tap's listening has an end" (lessons 2026-11-12); no microphone held open for a whole task.
- **B7: (a).** `Live.stop()` cuts her first (`interrupt()`), then closes. Why: the settled Q2 (Stop "silences her and ends her turn, no microphone"), and the user's U160 pick, "A silent card at the tap": what she was saying shows on a silent card now, not hours later in the next session.
- **B8: (a).** `Halves.stop()` calls `stopKokoro()` only while Kokoro is busy. Why: a Stop that only silenced annai's voice or closed Koe's microphone must not leave Koe unable to ask Kokoro until the next line.
- **The rest of the check's §8 "Facts the builder needs"** (items 1 to 9) are part of the plan.

### Note of 2026-12-17 (fix round 3, the main session's rulings on the design check): the Stop ends her question too

This replaces the reading of "the card stands" in the lines above (:24 "Her question's wait stays (the card stands)" and :291 "her question's wait stays under a tap's microphone (`own`)"), which stay as they were written. The user's words: "it stops her without opening the microphone, so the card stands and your music plays on" (2026-11-30); the page they saw said "It silences her and ends her turn without the microphone, so the music plays on and the card stands". "The card" is the silent card of a reminder she owed (U160), not her question. The Stop always ends every running turn of hers: `Agent.stop` lets the tap go, cuts her voice, closes the microphone, then `interrupt()` if busy, else sleeps. `own`, `behind` (the `stop(behind)` argument), halves' `talking.stop(...)` argument and `keepsCard` are gone; `stopKokoro` stays (Undo, Erase and the sign's Stop call it).

### Note of 2026-12-18 (fix round 13, design check 4's route D): her working microphone ends 8 s from the tap

This replaces the per-line end of B6 (a) above and BF14's reading of it (a line heard while she works keeps an end of its own, 8 s from the line's end), which stay as they were written; it also replaces three other places that said the same, also left as written: the call at line 140 (a heard line makes the microphone the turn's, which closes at the turn's end or becomes the after-window), line 315 (R2's fix: a line said while she works re-arms at the line's end) and line 388's recommendation (a line keeps 8 s from its end). Four review rounds found failures in that one rule (a chain of chatter holding the microphone and the music, a hung gate holding it, a verdict moving an end). The rule is now: a tap's microphone while she works ends 8 s from the tap; a line said across that end is heard to its end and the microphone closes then; nothing said or judged moves the end; a later line needs another tap. A microphone that a line joining her work has made her turn's keeps the tap's end (a line that wakes her makes it her turn's with no end of its own), and if her turn ends first, it closes then or becomes the window after she spoke (`#afterTurn`; that window's end, her last words plus Listen for an answer, can run past the tap's 8 s). Why: the per-line end was the plan's own addition, not the user's words, and a watch counts from its own start and resets only on its own firing (lessons 2026-11-04). Built in `#route`'s tapped branch (the `by` the tap set is read before `#turnsEar` and put back after); the extension after a line for her, the hold in `#armEar`'s timer for a line being judged and `#route`'s `end` parameter (taken in `#heard`) are gone.

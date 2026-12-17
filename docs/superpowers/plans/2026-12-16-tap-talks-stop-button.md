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
  `stopKokoro` goes (its one caller is dock.js:324). The Koe note "Kokoro was stopped" (:1313-1315): see builder question B1.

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
- **halves.js `#liveTapFailed()` (:1132) and `#idle()` (:1143):** "a tap on a half at work would stop its turn" is no longer true: `this.koeState !== 'live' && this.#idle(this.talking)` becomes `this.koeState !== 'live'`. This fixes the progress row's shape (a tap after a refused Live open, with Koe · Chat at work, started nothing; now it listens). `#idle()` goes if nothing else calls it (grep: only :1132 today).
- **halves.js `tap()` / `#tapNow()`:** unchanged; their return values lose `'stopped'`.
- **live.js `tap()` (:912-950):** the stop branch (:931-941) moves to `Live.stop()`. What is left: the cut branch (unchanged, Q5's Live rule: one audio stream), the Ignoring branch (unchanged, Q8), and a new "listening, its microphone starting, or a tap's open still connecting: nothing new" (`if (this.listening || this.#input || this.#readying) return 'listening'`, Q3). An urgent note not begun, and a session she opened by herself, fall to the last branch, which opens the microphone (`open('tap', { mic: true })`): listening is now what the tap means (the Deferred entry closes).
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
- **Removed:** "Thinking · tap to stop", "Sending… · tap to stop", "Waiting {0} s · tap to stop", halves' "Thinking" (if no other caller), "Kokoro is working", "Stop Kokoro" (check each with grep before removing its l10n rows; keep rows an older cached version still shows, per translating.md).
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

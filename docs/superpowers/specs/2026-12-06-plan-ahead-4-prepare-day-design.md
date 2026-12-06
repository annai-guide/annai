# Plan ahead, part 4: Prepare the day, as one job

A builder's guide to plan ahead's part 4: a button on the Itinerary that has Shiori prepare a day. Places in the examples are made up.

A file:line reference is a fact read in the code for this spec on 2026-12-06 ("checked"); **(my reading)** marks an inference; a number
from a real check names its report (the build machine's notes, not in the repo). "Spec" is docs/superpowers/specs/2026-10-15-annai-design.md;
"part 1", "part 2" and "part 3" are this folder's 2026-11-30-plan-ahead-design.md, 2026-11-30-plan-ahead-2-moments-design.md and
2026-12-01-plan-ahead-3-alternatives-design.md; "the draft" is the design note of 2026-11-29 the user answered (Q-BD).

## The goal, in the user's words (2026-11-29, from the trip; obvious spellings corrected)

1. "plan for a drive / route / trip before hand, pre generate and download what shiori will say on what waypoint where (also maybe at what
   time) before we are out in the wild with maybe spotty internet. (deterministic or planned mode maybe we wanna call this)"
4. "for the plan ahead, we are bring in some inspiration from the app shaka guide. which I mean we can plan the drive, have spots along the
   drive, have places for food or other stuff pre-planned ( also have plenty of alternative options ) also maybe have turn by turn
   navigations? this way, user can tune the drive before hand, preview it, and on the day, even completely without internet, can still
   navigate and enjoy their day? albeit without as much flexibility / able to adapt to changes of when shiori is around. I assume shiori on
   the drive on the day just for adaptability, make sure everything is still on track, and can work async ( in the background ) to the user
   as well."
6. "with the plan mode/feature in mind, shiori should be more proactive. in the actual trip, I basically need to ask shiori for everything,
   just like interacting with a chatbot..."

Standing (2026-11-12): "what I prefer is simple and robust solutions. Again that is #1 in our agent rules. DO NOT miss that. Clever design
sometimes also means accept known limitations early in design phase to avoid scope creeps and bring in more vectors". 2026-10-19: "we are an
agent on the go possibly with spotty internet." 2026-10-21: "would like to reduce test cost lol". 2026-11-30, on points 2 and 3: "yeah measure
after the plan ahead is done. and I expect the context for llm also probably need some change now that plan ahead is one of the core
features."

## What is agreed

The user's design answers of 2026-11-30 (docs/progress.md, Q-BD): "Pieces on plan items (Recommended)", no mode; the four limits, (a)
pieces, GPS and her voice only with annai in front, (b) no turn by turn in annai, (c) "No map for now (Recommended)", (d) no road route;
"Text, then clips"; "One tap away"; the parts in order. Parts 1 to 3 are released.

Part 4's agreed shape, the draft's item 4: "A button on the Itinerary: Shiori walks the day, proposes spots, writes the pieces and
alternatives, and the pack downloads round the new stops by itself. It can stop and go on, as the pack does. *New: the button and its
progress. A turn nobody watches stops after 50 model calls today (checked), so a long day needs that sized from a real run.*" Part 1's
paragraph: "the job runs the skill part 1 adds (prepare-a-day), so part 4 adds a button, its progress and its budget, not a second way to
write pieces."

## In short

- **One tap is the traveller's own line.** "Prepare this day" on a day's tab sends "Please prepare Fri, Apr 2 for us." into the trip's
  conversation as their words, by the path Driving's quick asks take (a tap that comes as words), and shows the conversation. She answers it
  as she answers "prepare tomorrow" typed today: the prepare-a-day skill, spots, pieces and other places. No new wake kind, no hidden text,
  no tool, no stored field, no job record.
- **Stop is today's Stop** (a tap on Shiori while she thinks; later, the Stop button of its own build). **Go on is the button again:** what
  she wrote stays (each write is a file and its Undo), and the skill gains two sentences: a day that already has spots, pieces or other
  places, she keeps what fits and does only the rest; asked for today, only what is still ahead.
- **The 50-call cap doesn't apply to it, and doesn't change.** A turn the traveller started has no step limit of annai's (checked:
  budgets.js:121-128; loop.js:267, 297; Spec §6.6), with one Shiori or two halves (Kokoro is woken by the line as the user's: halves.js:339,
  1462). The only turn of the job that meets the 50 is the one annai takes up by itself after iOS ends the page mid-job (a restart is not
  watched: Spec §6.6), and that one does only what was left. Measured whole days took 5 to 22 model calls; no long day was ever measured, so
  the real check measures one (§3).
- **What the traveller sees while it runs** is what a typed request shows: their line, the dock's "Thinking · tap to stop", with two halves
  Koe's word and Kokoro's line on what she is doing (koe/instructions.js:73), then her closing words, and the Itinerary drawn anew when they
  open it. One sentence under the button says what it does and to keep annai open until she is done.
- **annai in front:** locked or behind another app, the job pauses (iOS stops the page); back on screen it goes on, or a tap (Try again, or
  the button) goes on; a page iOS ended goes on by itself when the trip next opens. A known-limitation draft, the user's limit (a) applied
  to the job.
- **No Wi-Fi wait** (the traveller's tap runs on any connection, as their own Download does); **the pack changes nothing**: it already
  follows the plan by itself on Wi-Fi once the trip has one.
- **Cost** is a few cents a day on a Flash-class model to about a dollar on an Opus-class one (measured and arithmetic, §6); nothing is
  shown or confirmed before the tap, as for any line they send; Spending shows it after.
- **Her context and Koe's:** nothing new in any request; the skill grows by about 300 characters, read only when she loads it.

---

## 1. What the traveller sees

The evening before, at the inn, on Wi-Fi. They open the Itinerary from the conversation's top bar and tap tomorrow's tab, Fri, Apr 2:
Breakfast at the inn, Kestrel Bridge, lunch at Cliffside Diner, Gull Point, the evening's stay. At the top of the day is a button, **Prepare
this day**, and under it one line: "Shiori adds spots on the way, what she says at each stop, and other places for meals and stops. Keep annai
open until she's done."

They tap it. The conversation shows, with their own line, "Please prepare Fri, Apr 2 for us.", and the dock says "Thinking · tap to stop".
With two halves, Koe says a word ("On it.") and, a moment later, Kokoro's line comes through Koe: "I'm going along tomorrow's drive and writing
what to say at each stop." Two or three minutes later: "Tomorrow is prepared: I added Hollow Creek viewpoint and the old ferry landing on
the coast road, wrote what annai says at each stop, and kept other places for lunch and for Gull Point. You can read it all in the
Itinerary." The Itinerary now numbers the day, shows each piece's first sentence and "2 other places" under lunch, as parts 1 and 3 draw.

**Stopped and gone on.** Halfway, a friend calls; they tap Shiori ("Thinking · tap to stop"), and she stops. The Itinerary shows what she had
written: the two spots and three pieces, Undo beside each. After the call they tap Prepare this day again. She reads the day, keeps the two
spots and the three pieces, and writes the rest: the pieces still missing and lunch's other places. "I finished tomorrow: I kept what was
there and added …".

**The phone locked.** They tap it and put the phone face down; it locks after 30 seconds and iOS stops the page. When they pick it up she
goes on where she was, or the card "Shiori can't reach her model" shows with Try again, and Try again (or the button) goes on; on the rare
night iOS ended annai while locked, she goes on by herself when they open the trip again (§2.3).

**The day changed.** On the morning, lunch moves an hour later. Tapping the button again, she patches the lunch piece that said "leave by
one fifteen" and leaves the rest.

## 2. The job

### 2.1 One tap is the traveller's line

- **The tap sends a line of the traveller's,** in their words: `asUser(speaks)` (src/core/l10n.js:112, checked: the screens' language when
  they speak it, else English), through `ctx.agent.send(text, { chose: true })`, the path of Driving's quick asks (drive.js:20-26, 152-160;
  today.js:92-99 `askIn`, checked) and of a tapped answer (loop.js:1140-1164, checked: `chose` is "a tap … that comes as words"; the wake is
  `kind: 'user'`). Her transcript reads it as `[the user chose] "…"` (blocks.js:97, 127, checked). One door for a tap that stands for a typed
  line (docs/lessons.md, 2026-11-18, "A key and a plugin's tap are the dock's tap"): the builder gives `askIn` the trip as an optional
  argument (today it opens Driving's trip) and both screens call it.
- **The line:** `asUser(speaks)\`Please prepare ${date} for us.\``, the date as the tab names it (`day(key, true)`, intl.js:172-174,
  checked: "Fri, Apr 2"; Japanese "4月2日(金)"), formatted in the line's own language (English when the line falls back to English, so an
  English line never carries a Japanese date). Why words and not a hidden instruction: the line is what the conversation shows and keeps;
  a model reads it as any request; and the skill's description already names the ask ("When the user asks you to prepare a day or a drive
  ahead ("prepare tomorrow")"), which loaded the skill in every run of part 1's checks that counted it (its first check: 6 of 6 on the
  Flash-class model, 9 of 9 on the small one; its second, 12 of 12 across three models; its third, 5 of 5). No skill name in it:
  the traveller's own words don't carry one.
- **Which trip:** the Itinerary's own (`id`, ui plan.js:32, checked). When another conversation is open, the trip is opened first, as
  `askIn` and `askAbout` do (today.js:92-97; composer.js:212-221, checked), then the line is sent there.
- **Where it lands:** the conversation (`toTalk`, open-trip.js:40-45, checked), as Ask Shiori about this does. Why not stay on the
  Itinerary as Driving's quick asks do: the Itinerary is not drawn again as plan files change (it listens only for reminders: ui
  plan.js:76-86, checked), so it would show the day unchanged after she says it is done; drawing it again on every write while the traveller
  reads it would move rows under their finger. The conversation is where her answer, any question of hers and the Stop are; the Itinerary,
  one tap away in the top bar, is drawn fresh when opened.
- **A send that fails** (a full phone) shows the card Driving's quick asks show ("Shiori wasn't asked", drive.js:157-159, checked).

### 2.2 Stop, and go on

- **Stop is the dock's tap while she thinks** ("Thinking · tap to stop", loop.js:151-156; Spec §6.7: "The turn is over: opening the
  conversation again doesn't take it up", checked). The dock is on the Itinerary sheet too (shell.js:398, checked: every `#/trip/…` route has
  it). When the Stop button of its own build comes (docs/progress.md, "A tap on Shiori always means 'I want to talk'"), it is that button;
  part 4 needs nothing from it.
- **What a Stop keeps:** every spot, piece and set of other places she wrote before it: each is a write or a patch of its own plan file,
  kept with its Undo chip (ui plan.js:264, 298-320, checked), and the pack follows them (§5). Nothing is half-written: a write is one file.
- **Go on is the button again.** A new line, a new turn: she reads the day's items (the skill's step 1) and the new sentences (§7) tell her to
  keep what fits and do the rest. Her earlier look-ups are still in the conversation, unless a summary has cut them, so going on mostly
  re-reads rather than re-searches **(my reading)**.

### 2.3 No stored state, and what that costs

RULES #2: the job keeps nothing of its own. Which day, and what is done, are read from the plan files and her conversation, which exist
already. What each case costs the traveller:

| Case | What happens (code checked unless marked) | What the traveller does |
|---|---|---|
| A Stop | The turn ends; what she wrote stays (§2.2) | Taps the button again |
| Another conversation opened mid-job | "Shiori was in the middle of something. She picks it up when you come back." (docs/limitations.md, "A turn stops when another conversation is tapped") | Nothing: she goes on there |
| The phone locked, or another app in front, the page kept | iOS stops the page; a request in flight comes back on return, or fails and ends the turn with "Shiori can't reach her model" and Try again **(my reading: WebKit's handling of a suspended page's request is not measured)**; `away()` cuts only her add-on (loop.js:1576-1581) | Nothing, or Try again, or the button |
| iOS ends the page mid-job | At the next open of the trip her unfinished turn is taken up by a restart wake (loop.js:847-889; Spec §6.7) and she goes on from her conversation. A restart is not watched, so it stops after 50 model calls with the step-limit card (§3.3) | Opens annai; past 50, the button |
| Spend per day reached, or a Steps per wake they set | The budget's card (budgets.js:121-151); what she wrote stays | Raises it, or the button tomorrow |
| No connection | Her call fails at once: "Shiori can't reach her model", "This device is offline." (fallback.js:184-197, 779) | The button once online |
| Two devices | Each keeps its own copy of the trip (no sync: docs/progress.md, "Backups as a sync between two devices", not started); nothing of the job is stored to disagree | Prepares on the device they will carry |

A job record (which day, which items done, running or stopped) would add a state every case above must keep right, a reader to resume
from it, and rules for when it and the plan disagree (a stop after which the traveller edits the day). The plan already says what is done.

## 3. The step limit

### 3.1 What the code does (checked)

- `UNWATCHED_STEPS = 50` (budgets.js:112). `budgetStop` (:121-128) ends a turn at it only when no Steps per wake is set **and** the turn is
  not watched (`!watched`); a set Steps per wake applies to every turn.
- A turn is watched when a wake of the user's began or joined it: `isWatched` (loop.js:297) is `isTheirs` (:267: `kind` user, choice, a heard
  line not judged chatter, Try again), live mode turned on, or Koe's note or "answered" cue from a watched Koe turn; the turn's flag is set at
  its start and by every wake that joins (:2431, :2598), and read before each model call (:2665).
- With two halves, a line of the traveller's reaches Kokoro as `kind: 'user'` (halves.js:339 marks every msg.user Koe writes `split`; :1462
  wakes Kokoro with it), and Koe's note from a watched turn is watched too. The tests already pin a user's message running 60 calls with no
  card, and a user's message through Koe giving Kokoro a turn past 50 (test/unit/agent-budgets.test.js:350, 473).
- Spec §6.6: "Reminders, triggers, catch-ups …, recaps, restarts, live-mode sensing and housekeeping are not watched."

So the button's line, like "prepare tomorrow" typed today, makes a turn with **no step limit of annai's**. The draft's premise ("a turn nobody
watches") holds for the job only after a page iOS ended (§2.3).

### 3.2 What a day takes (measured)

| Real check (report) | Model | The day | Model calls a day | Time | Tokens and cost |
|---|---|---|---|---|---|
| part 1, first (plan-ahead-1-real-report.md) | gemini-3-flash-preview | 3 items, 2 drives of 44 to 46 km straight, no other places (part 3 not built) | en 9 to 11, ja 8 to 10 (a run is the prepare turn and a "move lunch" turn: the report's "a prepare turn with its move costs 8 to 18") | en 192 to 406 s (first replies timing out), ja 86 to 149 s | free keys |
| the same | gemini-3.5-flash-lite (substitute) | the same | en 9 to 14, ja 12 to 18 (with the move) | 24 to 141 s | free keys |
| part 1, second (plan-ahead-1-real2-report.md) | gemini-3-flash-preview | the same, the reworded skill | en 7 to 8, ja 7 to 8 | 40 to 276 s | free keys |
| the same | Opus 5.5 (OpenRouter) | the same | en 10, ja 8 | 123 s, 64 s | $0.53 en, $1.01 ja, the runs' own cost figures, the move turn included |
| the same | the user's local model | the same | en 17 and 22, ja 19 and 16 | 305 to 432 s | — |
| part 1, third (plan-ahead-1-real3-report.md) | gemini-3-flash-preview | the same, Japanese | 5 to 8 | 67 to 204 s | free keys |
| part 3, first (plan-ahead-3-real-report.md) | gemini-3.5-flash-lite (substitute) | 6 items: 4 meals and stops for other places, a booked dinner, a stay; no spot written | 8 to 16 (median 11.5); 8 to 16 look-ups | 48 to 109 s | 33K to 58K input, 74K to 208K more read from the cache, 3.0K to 6.2K output |
| part 3, third (plan-ahead-3-real3-report.md) | gemini-3.5-flash-lite | the same day after fix round 4 | 9 to 12 (median 10.5); 7 to 11 look-ups | 69 to 148 s | 36K to 51K input, 100K to 161K cached, 3.9K to 6.7K output |

What they don't measure: **a long day** (7 or more items, 3 or more drives, spots and other places together), **the job through two halves**
(every prepare run above was one Shiori), and the named model with other places (its free day ran out: part 3's report). In part 3's first
check she stopped after the first stop on 2 of 6 days, so its counts are low ones for a day prepared whole.

### 3.3 The number for this job: none of its own; 50 stays

- **The job's turn gets no cap of its own.** RULES #11: "No limit until there is a problem: a cap goes in when something real needs it,
  never in advance." The traveller is there and can stop it, as for anything they type; what bounds a turn they watch today still bounds it:
  the Stop, the stuck check (three identical calls, Spec §6.6), Spend per day and Steps per wake when they set them, and the skill, which
  walks the day's items once. A day of a cloud model took 5 to 16 calls (§3.2).
- **50 stays for annai's own turns, a restart included.** A restart after iOS ended the page takes up only what the killed turn left; every
  measured whole day, the local model's 22 included, is under 50, so a restart's rest is under it too on the days measured. A restart that
  reaches 50 ends with the step-limit card, whose words ("something she was doing on her own, with no one asking", budgets.js:146-150) are
  wrong for a job the traveller asked for; the button goes on. Drafted as part of the known limitation below.
- **What would change this:** the real check (§3.4). If a long day on the named model passes about 40 calls, the main session decides
  between a restart of a turn the traveller started counting as watched, and the limitation as drafted (Open question 2). Why 40 (my margin,
  not measured): a kill can come at the job's first calls, and the restart then does nearly the whole day again after a few calls reading it
  back (her conversation and the day's files), so a whole day near 45 can reach 50 in a restart.

### 3.4 What the real check measures for it

A long day (§Tests, "Real things"): model calls, look-ups, wall time, input, cached and output tokens and annai's own cost figure per day,
on the named model and on two halves; the largest of the runs against 50. The number the main session reads is the largest run's calls: all
runs under 40 leave §3.3 as it is.

## 4. On the screens

### 4.1 The Itinerary's button (src/ui/screens/plan.js)

- **Where:** at the top of a day's panel, before its timetable, drawn by `show(tab)` (ui plan.js:110-118, checked): the button, and under
  it its one line (`sub`). On today's tab it sits below today's top (where you are, Driving). One button per day: a day is what the skill
  prepares, and what the traveller previews.
- **When it shows:** on a day's tab (not "No time yet", not "Not on a day") that has rows, from today on (`tab.key >= today`, the keys being
  plain dates: ui plan.js:61-62, checked), where annai's own dock is there to send in (`canAsk(ctx)`, composer.js:202, checked; a plugin's
  dock has no box to ask in, as for Ask Shiori about this). Not on a past day: there is nothing ahead to prepare. The same label always: a
  day not prepared, partly, or whole; she does what is missing (§7).
- **What it does:** §2.1. The button is a plain button with no state: a second tap while she works sends the line again, which joins her
  turn as "[meanwhile, the user wrote]" or starts the next, and the skill's sentences make it harmless (she keeps what is written).
- **Nothing else changes on the Itinerary:** the numbers, piece lines, "Not heard", "N other places" and Undo chips are parts 1 and 3's; they
  are the day's progress, read whenever the Itinerary opens.

### 4.2 While she works

- **The conversation:** the traveller's line, her lines as she sends them, her closing words; no tool cards (the conversation shows her
  lines, not her calls: talk.js:35, checked). With two halves, Koe's word as it passes the line on, and Kokoro's short line on what she is
  doing and again when it is done ("When you start something the user waits for (saving a note, changing the plan) … first tell Koe in one
  short line … tell it again once a tool's result says it's done": koe/instructions.js:73, checked). One Shiori has no such line: a `speak`
  mid-job would listen after it (instructions.js:15, checked), so the skill asks for none.
- **The dock:** "Thinking · tap to stop" (loop.js:152, checked), the job's progress and its Stop.
- **The Itinerary** opened meanwhile shows what is written so far, drawn as it opens.

### 4.3 Locked, away, a failure, no connection

All of §2.3's rows: nothing new is drawn for them. The line under the button is the one new word about it: "Keep annai open until she's done."

### 4.4 Words, in four languages

Three new strings (l10n/ja.json, zh-Hans.json, zh-Hant.json; the strings check passes). The proposed Japanese and Chinese, to be re-read by a
native reader as parts 2 and 3's words were; `{0}` is the date as the tab writes it.

| English (source) | Japanese | Chinese (Simplified) | Chinese (Traditional) |
|---|---|---|---|
| Prepare this day | この日の準備をする | 准备这一天 | 準備這一天 |
| Shiori adds spots on the way, what she says at each stop, and other places for meals and stops. Keep annai open until she's done. | 途中の見どころ、立ち寄り先ごとにShioriが話す内容、食事や立ち寄り先のほかの候補を用意します。終わるまでannaiを開いたままにしてください。 | Shiori 会加上沿途景点、每一站要讲的话，以及用餐和停留的备选地点。完成前请保持 annai 打开。 | Shiori 會加上沿途景點、每一站要說的話，以及用餐和停留的其他選擇。完成前請讓 annai 保持開著。 |
| Please prepare {0} for us. (the traveller's line, `asUser`) | {0}の準備をお願いします。 | 请帮我们准备{0}的行程。 | 請幫我們準備{0}的行程。 |

The terms follow the app's: 旅程 / 行程 for the Itinerary, ほかの候補 / 备选地点 / 其他選擇 for "Other places" (part 3). Reused, not new:
"Shiori wasn't asked", "Try again.".

## 5. Connection and the offline pack

- **No Wi-Fi wait.** The pack keeps to Wi-Fi only for downloads annai begins by itself; the traveller's Download runs on any connection
  (keeper.js:43, 180-183, checked). The job is the traveller's tap, and its traffic is text: a day's requests are tens of thousands of tokens
  and its look-ups' pages (§3.2), a few megabytes at most **(my estimate)**, against a pack's minutes of downloads. The skill already
  asks for a connection ("while there is a connection").
- **The pack follows the new stops by itself, as built:** the pack's stops are the plan items with a place (`planStops`, pack/plan.js:95-117,
  checked), never a spot (part 1 §3), never an item's other places (only `item.place` is read); a swap writes the place, so the pack follows
  that. Once a trip has a pack, a change to its plan updates it by itself on Wi-Fi, with annai and that trip open, after the plan has been
  quiet a minute (`QUIET_MS`, keeper.js:29, 231-235, 256-276, checked): a job writing every few seconds is "quiet" a minute after its last
  write **(my reading)**.
- **Part 4 changes nothing there.** A trip with no pack gets none by itself (keeper.js:261, checked: no manifest, no download); the Itinerary
  already says "No offline pack yet." with its link, above the day (ui/offline-pack.js:126-134; ui plan.js:153, checked). The button does not
  start a first download: the pack's first download shows its size before it runs (Spec §11.5), and the pieces and other places need no
  pack (they are plan files).

## 6. Cost

- **Measured:** Opus 5.5, a 3-item day with a "move lunch" turn: $0.53 in English, $1.01 in Japanese (part 1's second check, the runs' own
  cost figures). The free Gemini keys cost nothing; their per-minute and per-day limits are in Known limitation 2 and the Tests.
- **Arithmetic from part 3's third check's median day** (42K input, 5.5K output, about 130K read from the cache: the substitute's tokens),
  at the prices annai's Gemini provider lists (plugins-official/provider-gemini/annai-plugin.json, checked, per million tokens): Gemini 3.5
  Flash Lite ($0.30 / $2.50 / $0.03 cached) about $0.03 a day; Gemini 3.8 Flash ($0.75 / $3.75 / $0.075) about $0.06, about $0.12 from
  2027-01-01 when its listed prices double. A long day costs more in proportion to its calls; the real check gives the figure.
- **Nothing shown or confirmed before the tap.** RULES #6: a confirmation is for a click whose loss the operator may not know; the tap loses
  nothing (what she writes has its Undo) and costs what the same line typed costs, which shows nothing before either. An estimate before the
  tap would need a number per model that nothing measures yet (RULES #11). After: Settings → Models → Spending, and per wake in the Trace
  (Spec §6.6). Spend per day, when set, stops the job with its card (§2.3).

## 7. The skill text (skills/prepare-a-day/SKILL.md)

One paragraph added at the end of "## When" (the section reads today: "When the user asks, before the day or the drive, while there is a
connection: the evening before, or days ahead. For several days, one day after another."):

```markdown
A day that already has spots, pieces or other places (asked again, or after they stopped you): read its items first, keep what is written and still fits, and do only the rest; patch a piece that no longer fits the plan (a time it names, what comes next). Asked for today: only what is still ahead.
```

- **Why:** the button again is the only "go on" (§2.2), so a second ask must not write a spot twice, rewrite a piece the traveller may have
  read or changed, or look up again what is done; and the day changed since (part 1's replanning step 6: a piece that names a time) is the
  same reading. "Asked for today" because the button is on today's tab too, and a piece for a stop already behind them is never said.
- **What it doesn't say:** a second ask doesn't check the stored hours again (part 3: hours carry the date she checked them; asked in words,
  she checks again). "Write them all again" is the traveller's to say in words.
- 297 characters; the skill is read only when she loads it. No change to her core instructions (instructions.js), the replanning, on-the-day
  or driving-companion skills, or the skills' manifest description.
- Checked against the real model before merge (§Tests).

## 8. Her context and Koe's

| What | Carried | Why |
|---|---|---|
| Kokoro's and one Shiori's requests | the traveller's line, once (about 40 characters); nothing in the now block or the system text | point 2: nothing grows every request; the user asked to measure request sizes after plan ahead is done |
| the skill | about 300 characters more, only in a turn that loads it | the same |
| Koe's `<today>` view and instructions | nothing new | Koe passes the line on, as any typed request (koe/instructions.js:27-55, checked) |
| the job's look-ups | stay in the conversation until a summary, as a typed "prepare tomorrow"'s do today; she already marks a finished task (`mark_done`, instructions.js:32, checked) so a summary may cut there | the measurement after plan ahead counts them (docs/progress.md, "Smaller requests"); running the look-ups in `task` helpers so the conversation keeps only their results is a lead for that measurement, not built here |

## 9. Numbers and their reasons

| Number | Value | Reason | Revisit |
|---|---|---|---|
| the job's own step limit | none | a turn the traveller started has none of annai's (Spec §6.6; budgets.js:121-128); RULES #11, no cap before a real need; measured days took 5 to 22 calls | the real check's long day passes about 40 calls on the named model: 50 less the few a restart spends reading the day back (§3.3) |
| a restart's limit | 50, unchanged (`UNWATCHED_STEPS`) | annai's own turns, Spec §6.6; a restart does only the rest of a day measured at 22 calls at most | the same |
| the button's days | today and later | a past day has nothing ahead to prepare | — |
| a Wi-Fi wait | none | the traveller's tap, as their own Download (keeper.js:43); text traffic | — |

## 10. Not in part 4

A job record, a progress bar or count of the job's own, a Stop of the job's own on the Itinerary (Open question 1); a step limit of the
job's own (Open question 2); the screen kept on while she works (Open question 3); preparing several days or the whole trip in one tap (the
skill does "one day after another" when asked in words); a first offline-pack download from the button; a cost estimate before the tap;
clips (part 5); the tap and Stop button (their own build).

---

# Known-limitation drafts

For the main session to ask about, each its own question; none is written into docs/limitations.md before the user's or chief's OK.

### 1. Prepare the day goes on only while annai is open
- **Kind:** known limitation (the user's limit (a), "pieces, GPS and her voice only with annai in front", applied to preparing a day).
- **What the traveller sees:** after a tap on Prepare this day, Shiori works only while annai is on screen. With the phone locked (auto-lock
  included) or another app in front, she pauses; back in annai she goes on, or the card "Shiori can't reach her model" shows and Try again
  or the button goes on. If iOS ended annai meanwhile, she goes on by herself the next time the trip opens; that turn stops after 50 model
  calls, with the card "Shiori stopped: step limit", whose words say she was working on her own with no one asking; the button goes on.
  What she wrote before stays in every case. The line under the button says to keep annai open until she's done.
- **Why:** an iPhone stops a web page it doesn't show; keeping the screen on is the traveller's (Settings keeps it on only while GPS is on),
  and annai keeps no job of its own to resume (RULES #2): her conversation and the plan are what she goes on from. A restart is one of
  annai's own turns, which stop at 50 (Spec §6.6).
- **Revisit when:** the user's phone check shows a job lost at a lock more than now and then, or a long day's restart reaches 50 (the real
  check, §3.3).
- **Approved:** (waiting: Open question 3 decides whether the screen is kept on instead).

### 2. On a free model key, preparing a day can stop at the key's limit of requests a minute
- **Kind:** known limitation.
- **What the traveller sees:** with a free Gemini key and no second model in Shiori's list, a job that makes its calls quickly can stop
  partway with "Shiori can't reach her model": the provider allowed 5 requests a minute and asked annai to wait about a minute. What she
  wrote stays; the button (or Try again) a minute later goes on.
- **Why:** measured on part 1's second check: a free key's "5 requests per minute on Free Tier … retry in 54s" ended one prepare turn at its
  8th call. annai waits only a retry under 10 s inside a call (`SHORT_WAIT_MS`, fallback.js:31, 457-458, checked); a longer one rests the
  model, so with no other model the turn ends. Waiting a minute inside a call would hold every request annai makes, voice ones included,
  for the same minute, a change to the one rule every send takes (fallback.js:445-475), for a provider's free tier.
- **Revisit when:** a traveller on a free key meets it, or the real check (§Tests) counts it on a long day; the fix then: a wait for a
  short retry-after only when no other model can answer and the call is not a voice turn's.
- **Approved:** (waiting).

---

# Every place the change must reach

**Screens**
- src/ui/screens/plan.js: the button and its line on a day's tab (§4.1), the tap (§2.1), the failure card; its header comment names the
  button.
- src/ui/today.js: `askIn(ctx, text, trip = drivingTrip(ctx))`, so the Itinerary and Driving send a tap's words by one door (§2.1); its
  callers in src/ui/screens/drive.js unchanged.
- src/ui/base.css: only if the button's row needs a rule of its own (the `acts`, `btn` and `sub` classes exist).
- The date in the line formatted in the line's language (§2.1): through `day()` when the line is in the screens' language, else an English
  `Intl.DateTimeFormat` with the same options (intl.js:172).

**Skill**
- skills/prepare-a-day/SKILL.md: §7's paragraph; then `npm run stamp`, so shell.json carries the new file's hash for offline use.

**Words**
- l10n/ja.json, zh-Hans.json, zh-Hant.json: §4.4's three strings; the native re-read.

**Docs**
- The Spec: §16.2 (the Itinerary: Prepare this day on a day's tab, what it sends and where it lands); §6.6 needs nothing (a tap that comes
  as words is the user's message, already "watched").
- Part 1's spec, "Part 4" (:81-85): one sentence pointing here, and that the tap is the traveller's line, so the 50 applies only to a restart.
- README, "Itinerary and bookings": one sentence after "Prepare a day ahead" ("Or tap Prepare this day on a day of the Itinerary: the same
  ask in one tap; tap it again after a stop or a change and she does the rest. Keep annai open while she works."), and a line for each
  limitation the user or chief approves.
- docs/limitations.md: the approved entries (the main session). docs/progress.md: part 4's row (the main session).
- No lessons entry: no API, stored format or module interface changes (`askIn` is a screen helper; RULES, "APIs": helpers inside one
  module change freely). If the builder changes more than `askIn`'s optional argument, the lessons check applies.

**Not touched:** src/core/agent/* (budgets.js keeps `UNWATCHED_STEPS = 50`), src/core/koe/*, src/core/pack/*, her and Koe's instructions and
context, plan files' schema, the other skills.

The size budget grows by the feature's own bytes (about 1 to 2 KiB: the button, three strings in four files, the skill's paragraph, my
estimate), with its reason, as parts 1 to 3's did.

---

# Tests

The command: `npm run check` (types, unit tests, size, stamp, catalog, strings), then the e2e specs below with Playwright.

## Unit (test/unit)

- **builtin-skills.test.js:** prepare-a-day carries §7's paragraph, word for word (as the file pins the skill's other lines).
- **agent-budgets.test.js:** a tap that comes as words (`send(text, { chose: true })`) runs 60 tool calls with no step card; with two halves,
  Koe passes a `chose` line on and Kokoro's turn runs past 50; a restart that takes up a turn of the user's cut by a reload stops at 50 with
  the step-limit card (the limitation's words, pinned before they are written: LESSONS.md, "The way out an alert or a documented limitation
  names is run … before it is written"); with Steps per wake 5, a `chose` line's turn stops at 5.
- **today.js's `askIn`** (where its tests live, or a new small one): with a trip given, it opens that trip when another is open and sends the
  line there with `chose`; with none, Driving's trip as before.

## End to end (test/e2e/plan-ahead.spec.js)

With a trip of made-up places whose days are today and later, and the scripted stand-in model:
- A day's tab from today on shows Prepare this day and its line; a past day's tab, "No time yet" and "Not on a day" don't; a day with no
  rows doesn't.
- The tap shows the conversation with the traveller's line, "Please prepare Fri, Apr 2 for us." (with Japanese screens and Japanese spoken,
  「4月2日(金)の準備をお願いします。」; with Japanese screens and English only spoken, the English line with an English date); the
  stand-in's request carries it as `[the user chose] "…"`; the stand-in writes a spot and a piece; the Itinerary, opened again, numbers the
  day and shows the piece's line.
- From the Itinerary of a trip that isn't the open conversation: the tap opens that trip and the line lands there, not in the one that was
  open.
- Stop and go on: the stand-in writes one spot, then waits; a tap on Shiori stops it; the Itinerary shows the spot with its Undo; the button
  again sends a second line, and the stand-in's next request holds both lines and the spot's write.
- In each language, the three new strings (l10n.spec.js).

Run with them, unchanged: plan.spec.js, plan-alternatives.spec.js, plan-moments.spec.js, drive.spec.js (the quick asks through the changed
`askIn`), voice-talk.spec.js, l10n.spec.js.

## Real things (RULES #12)

Before merge, through the agent with the real skills, as parts 1 to 3's checks were run: annai's memory store with the core-schemas, files,
places and web plugins, the skills from the branch, the branch's core text, `callRole` with Google keeping the conversation, the line sent
by the button's own call (`send(line, { chose: true })`; the screen is the e2e's). Free Gemini key lines 1 to 11 (never 12), read inside the
process and never printed; the named model gemini-3-flash-preview (parts 1 to 3's), and where its free day runs out, gemini-3.5-flash-lite
as a labelled substitute, never added to the named numbers; the user's local model, which they allowed for tests (2026-11-19), for one cell.
Public places the models can look up, as the earlier checks used; the report, with their names, stays on the build machine. Google's calls
spaced as part 1's second check spaced them (12.5 s a key), so the per-minute limit doesn't cut a counted run; a run cut by it is counted
apart (Known limitation 2). A long day can pass one free key's 20 requests a day for a model: give the run's role the same model twice, on
two key lines (annai's own fallback moves on when one rests), and count the 429s. Kept Google turns deleted at the end of each run.

| Cell | Runs | It must show |
|---|---|---|
| A. A long day, one Shiori | 3 English, 3 Japanese, named model; 1 English on the local model | a made-up schedule over public places: 8 items (a start, 2 meals, 3 stops with time, a booked dinner, a stay), 4 drives of 30 to 80 km; counted: **model calls** (the number §3.3 reads: the largest run against 40 and 50), look-ups, wall time, input, cached and output tokens, annai's own cost figure; spots, pieces and other places written as parts 1 and 3's checks count them; her closing line reached the traveller |
| B. Stop and go on | 2 English, 1 Japanese | the harness stops the turn (the dock's Stop: `interrupt()`) after about a third of A's median calls, then sends the line again: no spot written twice, no piece written before the stop rewritten (count each), the rest done, the second turn's calls |
| C. The day changed | 2 English | after A's day, lunch moved an hour (the traveller's Change it: a patch by the harness), the line again: the pieces that name lunch's time patched (count), nothing else rewritten (count), no new look-up of what is done |
| D. Two halves | 2 English, 1 Japanese, Koe · Chat and Kokoro on the named model | Koe passes the line on and says nothing of the day of its own; Kokoro's line on what she is doing reaches the traveller; Kokoro's turn runs with no step-limit card; its calls and cost beside A's |

About 15 runs; at 15 to 30 calls a run (my estimate for a long day: the measured days of 3 to 6 items took 5 to 22) about 300 to 400
requests: two free days, or the substitute where the named model's day runs out. Each cell's numbers go in the report with the model that made them.

**The user's phone, after release** (their check list): tap Prepare this day and let the phone lock (30 s auto-lock), unlock after two
minutes: does the job go on, show the card, or restart; with GPS on (the screen kept on) the same job not locking. It is what Known
limitation 1's "revisit when" and Open question 3's other answer are read against.

---

# Open questions for the main session

1. **The job's own progress and Stop.** The draft's item 4 (in the recommended bundle the user picked: "the parts in order"): "the button
   and its progress"; "It can stop and go on, as the pack does"; part 1: "a button, its progress and its budget". *Recommended:* none of its
   own: the dock's "Thinking · tap to stop" is its progress and its Stop, the Itinerary's rows are what is done, and the button again goes
   on (§2.2, §4.1). Why: a progress or Stop of the job's own on the Itinerary needs to know a job runs and for which day, a state kept in
   memory or stored, with every case of §2.3 to keep right; the pack has a done/total, and a model's day has none to show. Other answers: (b)
   a count under the button, worked out from the plan ("Shiori's words on 5 of 8 stops; other places on 2"), no state; (c) a job state with
   "Preparing… · Stop" on the Itinerary.
2. **Its budget.** The draft: "A turn nobody watches stops after 50 model calls today, so a long day needs that sized from a real run." The
   tap is the traveller's line, which has no step limit of annai's (§3.1). *Recommended:* no limit of the job's own and 50 unchanged; the
   real check's long day is read against them (§3.3). Other answers: (b) a limit of the job's own, set from the real check's largest day with
   a margin; (c) a restart that takes up a turn the traveller started counts as watched (it changes Spec §6.6's "restarts … are not
   watched" for that case, and the step-limit card's wrong words with it).
3. **The screen while she works.** *Recommended:* words under the button ("Keep annai open until she's done.") and Known limitation 1, until
   the user's phone check (§Tests) shows how often a lock loses the job. Other answer: (b) hold the screen on while a turn the traveller
   started runs, in the existing keep-awake (wake-lock.js:24, checked: today only while GPS is on); its setting's words, "Keep the screen on
   while GPS is on" (ui/screens/voice.js:61), change in four languages, and whether the wake lock works in the installed app is still on the Spec's
   device checklist (Spec, "Device checklist": "wake lock in the installed app").

# Calls to confirm

Each place this spec went beyond the user's words, the draft or parts 1 to 3:

1. **The tap is the traveller's line, not a wake of annai's own** (§2.1): it makes the job watched, so the draft's "50 model calls" doesn't
   apply to it (Open question 2).
2. **The tap lands in the conversation,** not on the Itinerary as Driving's quick asks stay (§2.1).
3. **No job state, no progress and no Stop of its own** (§2.3; Open question 1): "as the pack does" is met by today's Stop and the button
   again, not by a Stop and "Download the rest" of its own.
4. **The button again does only what is missing,** keeps what fits, patches a piece that no longer fits; "all over" is asked in words (§7).
5. **Today only what is still ahead** (§7), and **no button on a past day** (§4.1).
6. **One line under the button** says what it does and to keep annai open (§4.4): the one new sentence about the lock.
7. **No Wi-Fi wait** for the job (§5).
8. **The button doesn't start a first offline-pack download** (§5): a trip with no pack keeps the Itinerary's "No offline pack yet." line.
9. **No cost shown or confirmed before the tap** (§6).
10. **`askIn` takes the trip** (§2.1), so Driving and the Itinerary share one door for a tap's words.
11. **The line's wording** ("Please prepare {day} for us.") and the date in the line's own language (§2.1, §4.4).
12. **The real check's long day** (8 items, 4 drives) is my choice of "long", and **about 40 calls** is my margin for when the restart's 50
    needs a decision (§3.3); so are its run count (about 15) and the local model's one cell (§Tests).
13. **Known limitation 2** (a free key's per-minute limit) is drafted though no code of part 4 causes it: the button makes the fast, long
    turns that meet it common.

# Plan ahead, part 4: Prepare the day, as one job

A builder's guide to plan ahead's part 4: a button on the Itinerary that has Shiori prepare a day. Places in the examples are made up.

A file:line reference is a fact read in the code for this spec on 2026-12-06, and again for its revision after the spec check the same day
(main at 5bc9465de; in the files this branch changes, and in those main's merge moved, the lines as built at the branch's head after main's merge
(38dd2f561), read again at its final words pass) ("checked"); **(my reading)**
marks an inference; a number from a real check names its report (the build machine's notes, not in the repo). "Spec" is
docs/superpowers/specs/2026-10-15-annai-design.md; "part 1", "part 2" and "part 3" are this folder's 2026-11-30-plan-ahead-design.md,
2026-11-30-plan-ahead-2-moments-design.md and 2026-12-01-plan-ahead-3-alternatives-design.md; "the draft" is the design note of 2026-11-29
the user answered (Q-BD).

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
9. "… also ui interaction with shiori not very clear... maybe touching her always wake she up? and when she is working, the stop button next
   to the working will stop her?"

Standing (2026-11-12): "what I prefer is simple and robust solutions. Again that is #1 in our agent rules. DO NOT miss that. Clever design
sometimes also means accept known limitations early in design phase to avoid scope creeps and bring in more vectors". 2026-10-19: "we are an
agent on the go possibly with spotty internet." 2026-10-21: "would like to reduce test cost lol". 2026-11-30, on points 2 and 3: "yeah measure
after the plan ahead is done. and I expect the context for llm also probably need some change now that plan ahead is one of the core
features."

## What is agreed

The user's design answers of 2026-11-30 (docs/progress.md, Q-BD): "Pieces on plan items (Recommended)", no mode; the four limits, (a)
pieces, GPS and her voice only with annai in front, (b) no turn by turn in annai, (c) "No map for now (Recommended)", (d) no road route;
"Text, then clips"; "One tap away"; first build: "Pieces first (Recommended)". Parts 1 to 3 are released.

Part 4's agreed shape, the draft's item 4: "A button on the Itinerary: Shiori walks the day, proposes spots, writes the pieces and
alternatives, and the pack downloads round the new stops by itself. It can stop and go on, as the pack does. *New: the button and its
progress. A turn nobody watches stops after 50 model calls today (checked), so a long day needs that sized from a real run.*" Part 1's
paragraph: "the job runs the skill part 1 adds (prepare-a-day), so part 4 adds a button, its progress and its budget, not a second way to
write pieces."

## In short

- **One tap is the traveller's own line.** "Prepare this day" on a day's tab sends "Please prepare Fri, Apr 2 for us." into the trip's
  conversation as their words, by the path of a tap that comes as words (`send(text, { chose: true })`, as Driving's quick asks), and shows
  the conversation. She answers it as she answers "prepare tomorrow" typed today: the prepare-a-day skill, spots, pieces and other places. No
  new wake kind, no hidden text, no tool, no stored field, no job record. When the Itinerary's trip isn't the open conversation (for example
  after its open failed), the tap opens it first, as Ask Shiori about this does, and sends nothing if it won't open; the line goes to that trip
  whatever opens meanwhile, and the conversation shows only if that trip is still the open one (§2.1).
- **Stop is the Stop beside her work:** the sign above the bar, "Thinking… [Stop]", with one Shiori and with two halves (a tap on Shiori
  talks; since the tap-and-Stop build, 2026-12-17). **Go on is the button again:** what
  she wrote stays (each write is a file and its Undo), and the skill asks her, on a day that already has spots, pieces or other places, to
  read it again as it is, keep what fits, patch a piece that names a time or an item that changed, and do only the rest; asked for today,
  only what is still ahead (§7).
- **No step limit of annai's on it, nor on any turn** (the user's U282, 2026-12-06: "Take it out (Recommended)"; Spec §6.6). A turn the
  traveller started never had one, with one Shiori or two halves (Kokoro is woken by the line as the user's: halves.js:341, 1481). The
  50-call stop of a turn nobody watches, which met the job only in a restart (a turn cut by another conversation opened mid-job, a reload or
  an update of annai, or iOS ending the page, taken up with only what was left) or when the line answered her wait in a turn annai began
  (§4.1), is gone since U282, its own build (unwatched-out-next). Measured whole days took 5 to 22 model calls in parts 1 and 3's checks, and
  part 4's up to 42, for the rest of a day from 10:00 on the substitute model (a fresh tap, not a restart); no restart was measured (§3.3).
- **A long day can end part-done with no cap reached** (`FORCED_STEPS`, §3.1): after 10 forced calls, or once she has reached the traveller or
  told Koe, a reply in words ends her turn. The real check counts the days whole after one tap; the button again goes on from what is
  written (§7; the named model's rerun measures it). No design change now.
- **What the traveller sees while it runs** is what a typed request shows: their line, the sign's "Thinking…" beside its Stop (with two halves, the sign says "Thinking…" too, Koe's word and Kokoro's line through Koe, koe/instructions.js:73), then her closing
  words, which the skill asks to name each meal or stop still missing its other places or its piece (§7; the named model's rerun measures
  it). The Itinerary is drawn anew when they open it and, while it is on screen, again once the app is idle after a change to its plan, a
  booking or the trip's record, whoever made it; never at each write, and not while a press is on (§2.1). One sentence under the button says
  what it does and to keep annai on screen until she is done.
- **annai on screen:** locked or behind another app, the job pauses (iOS stops the page); back on screen it goes on **(my reading, until the
  phone check)**, or a tap (the button, or with one Shiori the note's Try again) goes on; after a page iOS ended, a restart turn takes it up
  when the trip next opens, told her turn was cut off (the approved entry "A reload in the middle of annai's own turn is finished later");
  whether she finishes the day then is the model's, not measured. **The screen is held on while she works** (the user's answer to Open
  question 2, U272, 2026-12-06: "Hold the screen on (Recommended)", for a turn the traveller started; built for her turns, housekeeping, waits
  and wakes, whatever started them, the user's U281, "As built" (2026-12-06)): the existing keep-awake holds it
  while either half runs (a turn, housekeeping or a wake queued), unless that half waits on her question's card, or while a Koe · Realtime
  session is open, with GPS off too, so auto-lock no longer pauses her **(not yet checked on a phone)**; the side button or another app still
  does (Known limitation 1, narrowed to them; the wake lock in the installed app is a device check, §Tests). A reminder repeating every few
  minutes may so keep the screen on while annai is on screen, where auto-lock is longer than the gap between her turns **(not yet checked on a
  phone)**; the setting off stops it (§4.3).
- **No Wi-Fi wait** (the traveller's tap runs on any connection, as their own Download does); **the pack changes nothing**: it already
  follows the plan by itself on Wi-Fi once the trip has one (spots and other places are not in it).
- **Cost** of the 3-item day measured: $0.53 and $1.01 on Opus 5.5 (with a "move lunch" turn); a few cents on a Flash-class model
  (arithmetic from a 6-item day's tokens); a long day costs more in proportion to its calls, and the real check gives its figure (§6).
  Nothing is shown or confirmed before the tap, as for any line they send; Spending shows it after.
- **Her context and Koe's:** nothing new in any request; the skill grows by about 350 characters, read only when she loads it.

---

## 1. What the traveller sees

The evening before, at the inn, on Wi-Fi. They open the Itinerary from the conversation's top bar and tap tomorrow's tab, Fri, Apr 2:
Breakfast at the inn (booked with the stay: asked for a piece, never for other places, so it never shows "No other places"), Kestrel Bridge,
lunch at Cliffside Diner, Gull Point, the evening's stay. At the top of the day is a button, **Prepare
this day**, and under it one line: "Shiori adds spots on the way, what she says at each stop, and other places for meals and stops. Keep annai
on screen until she's done."

They tap it. The conversation shows, with their own line, "Please prepare Fri, Apr 2 for us.", and the sign says "Thinking…" beside its Stop.
With two halves, Koe says a word ("On it.") and, a moment later, Kokoro's line comes through Koe: "I'm going along tomorrow's drive and writing
what to say at each stop." Two or three minutes later: "Tomorrow is prepared: I added Hollow Creek viewpoint and the old ferry landing on
the coast road, wrote what annai says at each stop, and kept other places for lunch and for Gull Point. You can read it all in the
Itinerary." The Itinerary now numbers the day, shows each piece's first sentence and "2 other places" under lunch, as parts 1 and 3 draw.

**Stopped and gone on.** Halfway, a friend calls; they press Stop on the sign ("Thinking…" beside it; a tap on Shiori listens and the prepare goes on), and she stops. The Itinerary shows what she had written: the two spots and three pieces, Undo beside each, with "Nothing to
say here yet" and "No other places" where something is still missing, and the line under the button now says it first ("Still missing: what
Shiori says at Gull Point; other places for Lunch at Cliffside Diner and Gull Point. Keep annai on screen until Shiori is done."; since U312,
§4.1). After the call they tap Prepare this day again, and their line carries that sentence. She reads the day, keeps the two spots and the three pieces, and writes the rest: the pieces still missing
and the other places for lunch and for Gull Point. "I finished tomorrow: I kept what was there and added …".

**The phone locked.** They tap it and put the phone face down. With "Keep the screen on while GPS is on or Shiori is working" on (the default)
the screen stays on while she works, and goes off by itself once she is done **(not yet checked on a phone)** (§4.3; the keep-awake, U272).
Had they pressed the side button (or the setting been off, or the browser refused the lock), iOS stops the page **(my reading: WebKit's
suspension of a page out of sight is not measured on the user's phone)**. When they pick it up she goes on where she was **(my reading, until
the phone check)**, or the button goes on **(my reading: WebKit's handling of a suspended page's request is not measured; the user's phone
check, §Tests)**; the conversation's note "Shiori can't reach her model" also offers Try again, except while Koe is talking, until
something newer is in the conversation (src/ui/screens/talk.js:575); on the rare night iOS ended annai while locked, a restart turn takes the
job up when they open the trip again, told her turn was cut off, and whether she finishes the day then is the model's, not measured (§2.3).

**The day changed.** On the morning, lunch moves an hour later. Tapping the button again, she goes on from what is written: she patches the
lunch piece that said "leave by one fifteen" and leaves the rest.

These two returns are what the skill asks of her (§7); its words for them are not measured yet, and the named model's rerun checks them
(with their first form, in part 4's real check on the substitute model: asked again after a Stop at a later point, she read the day again
first in 0 of 4; after lunch moved, in 2 of 4 second asks (0 of 2 with no piece naming lunch's time, 2 of 2 with seeded pieces naming its
old time), and she patched none of the stale pieces (0 of 2)).

## 2. The job

### 2.1 One tap is the traveller's line

- **The tap sends a line of the traveller's,** in their words: `asUser(speaks)` (src/core/l10n.js:112, checked: the screens' language when
  they speak it, else English), through `ctx.agent.send(text, { chose: true, scope: id })` (the scope: "Which trip" below), the path of
  Driving's quick asks (drive.js:20-26, 152-160; today.js:89-99 `askIn`, checked) and of a tapped answer (loop.js:1140-1164, checked:
  `chose` is "a tap … that comes as words"; the wake is `kind: 'user'`). One Shiori reads it as the line itself, or `[meanwhile, the user wrote] …` when it joins her turn (transcript.js:230,
  checked); Koe and Kokoro read `[the user chose] "…"`, joining or not (blocks.js:97, 127, checked).
- **The line:** `asUser(speaks)\`Please prepare ${date} for us.\``, the date as the tab names it, `day(key, true)` (intl.js:172-174, checked:
  "Fri, Apr 2"; Japanese "4月2日(金)"), in the screens' language with the phone's region (intl.js:1-16, checked). When they don't speak the
  screens' language the line is English and its date stays the tab's ("Please prepare 4月2日(金) for us." on Japanese screens): the date as
  they see it, which a model reads either way. Why words and not a hidden instruction: the line is what the conversation shows and keeps; a
  model reads it as any request; and the skill's description already names the ask ("When the user asks you to prepare a day or a drive
  ahead ("prepare tomorrow")"), which loaded the skill in every run of part 1's checks that counted it (its first check: 6 of 6 on the
  Flash-class model, 9 of 9 on the small one; its second, 12 of 12 across three models; its third, 5 of 5). No skill name in it: the
  traveller's own words don't carry one.
- **On a part-prepared day the line names what is still missing** (the user's U312, 2026-12-08, "Name gaps, tap fills (Recommended)", on
  Q-CX: "annai works out from the plan what each meal or stop still lacks (no stored state) and shows it to her before she speaks, in the
  Itinerary ("No other places"), and on the button of a part-prepared day ("Still missing: ..."), so a second tap asks for exactly that"). On
  a prepared day (one where an item has a piece or other places: `gapsShown`, core plan.js, the one gate for the marks and this line), a second sentence follows the line, from the same answer the
  Itinerary's marks read (`lacks`, core plan.js, §4.1, asked of each item as stored), for the day's rows still ahead (on today's tab, those
  not over: `isOver`, as the "Not heard" marks read it): "Please prepare Sat, Apr 3 for us. Still missing: what Shiori says at Test Lighthouse;
  other places for Lunch at Cliffside Diner." (one sentence of its own when only one kind is missing), by each row's name as the
  Itinerary shows it (in the line sent, since 2026-12-24, each quoted, whole: the names are the plan's, not the traveller's words), joined as the screens' language joins a list. A day nobody prepared, or one with nothing missing ahead, sends the line
  alone. It is worked out at the tap from the day's rows, nothing stored; in the line's language (`asUser`, as the line). Before the tap the
  button's own line says the same sentence first, in the screens' language, then "Keep annai on screen until Shiori is done." in place of what
  the tap does (§4.1; the gaps-next review of 2026-12-08 read the pick's "on the button" as the button, not only its tap: the main session's
  call). Why: on a prepared day the line alone was answered "already
  prepared" in 1 to 2 model calls with nothing read (plan-ahead-5's follow-up, 3 of 3), while stops still lacked other places, and her
  closing had named a gap on 1 of 16 gap days over three rounds, and a second ask after a Stop filled 0 of 4 (cell B; both as the design
  check of 2026-12-08 counts them).
- **Which trip:** the Itinerary's own (`id`, ui plan.js:33), which is the open conversation's in every state found but two (checked): moving
  to a trip's Itinerary opens its conversation (`openTrip`, open-trip.js:23-29), a Live session or not (opening closes it: halves.js:926-927);
  `target` is set as the open starts (loop.js:809); "#/plan" goes to the open one's (router.js:41-46). The first state: that open failed ("That
  conversation didn't open", open-trip.js:7-16; loop.js:822 keeps the one open), and the Itinerary still shows its trip. So the tap opens the
  Itinerary's trip first when it isn't the open one, and sends only once it is open, as Ask Shiori about this does (`askAbout`,
  composer.js:212-221, checked); an open that fails sends nothing and shows "That conversation didn't open" again (or the storage card for a
  full phone). The line never lands in another trip, whatever state led there. The second state (the final review's F1): the traveller opens
  another conversation while the tap's open runs; the open in flight is let go and resolves all the same (loop.js:809, 836), so the line is
  sent with the Itinerary's trip as its scope (loop.js:1154; `Halves.send` passes it on, halves.js:968-971): it is written into that trip's
  log and waits there, and a restart turn takes it up when the trip next opens, told "Another conversation was opened before you answered."
  (after a reload meanwhile, "annai restarted before you answered.": loop.js:874-888; §2.3). The tap then
  shows no conversation: the traveller stays where their own open took them (`toTalk` only while the Itinerary's trip is the open one).
  The trade-off, Not an issue (the main session's call): the line waits in the Itinerary's trip and is answered when it next opens, the rule
  of the approved entry "A turn stops when another conversation is tapped" ("She picks it up when you come back"); what the traveller sees
  is their own last choice. Not Driving's `askIn`: with a Live session open it sends into the open
  conversation instead (today.js:94-98), here another trip's. `askIn` is unchanged.
- **Where it lands:** the conversation (`toTalk`, open-trip.js:40-45, checked), as Ask Shiori about this does, while the Itinerary's trip
  is the open one (above). Why not stay on the Itinerary as Driving's quick asks do: the conversation is where her answer, any question of
  hers and the Stop are. The Itinerary is not drawn again at each of her writes (drawing it again on every write while the traveller reads
  it would move rows under their finger). One tap away in the top bar, it is drawn fresh when opened and, while it is on screen, again once
  the app is idle after a change to its plan, a booking or the trip's record, whoever made it: her turn, however it began (the button, a tap
  on Shiori, Koe passing a line on, live mode, a plugin's send), or the traveller's own change, an Undo for one (the final review's B1, the
  re-review's R1, the design check of 2026-12-06, whose probe drew one screen for the traveller's Undo). The shell follows the
  workspace's change feed, as live mode and the pack follow the plan (`ws.onChange`: live.js:1208-1224, keeper.js:228, checked): a write
  to a `PLAN_FILE`, a `BOOKING_FILE` or `/trip.json` while an Itinerary is shown sets one bit; once `agent.idle()` settles, the screen is
  drawn again through `redraw()`, the path of a draw nobody asked for (shell.js, after the `went` handler, as built). A turn that wrote
  nothing draws nothing. The listener returns nothing: the workspace awaits what a listener returns (workspace.js:319-321, checked), and her
  write would wait for her own turn's end. Such a draw waits while the traveller types in a field or drags a row, and while a press is on
  (`holds()`, shell.js, with dock-hides.js's press: from a finger's or a mouse button's pointerdown to its click, or 400 ms after it is up,
  as built), so a tap held across it lands on the row pressed (the re-review's A4). A press that ends in neither a pointerup nor a
  pointercancel keeps every such draw waiting until the next press ends: the Itinerary's, and Driving's too (its redraw when the trip in play
  changes, as a line said can move it: `followPlay`, shell.js). Re-review 3 probed, with synthetic events, a pointerdown with no end (both
  engines: the draw held 4 s and more, then came about 0.8 s after the next tap) and a target removed mid-touch (Chromium: its pointerup
  and click still reached the document); a desktop's right-click menu was left to reading, and an iPhone's touch on a target taken off the
  page is not verified. Not an issue (the main session's call): a press whose end the browser never reports is lost input; the next touch
  ends it, and nothing is lost: a late draw, of the Itinerary or of Driving, healed by that touch.

### 2.2 Stop, and go on

- **Stop is the Stop beside her work** (since the tap-and-Stop build, 2026-12-17: a tap on Shiori always talks, and Stop stops all of her, the
  sign above the bar saying "Thinking…" or "Working on …"; spec §6.7, §16.2). Before it: with one Shiori, a tap on Shiori while she thinks ("Thinking · tap to stop", loop.js:152, 4358-4361; Spec §6.7:
  "The turn is over: opening the conversation again doesn't take it up", checked). With two halves a tap on Shiori talks to Koe
  (halves.js:1039-1046) and the dock says "Thinking" with no "tap to stop" (halves.js:92-96); Kokoro's Stop is the sign beside it, "Kokoro is
  working · Stop" (dock.js:320-324; `stopKokoro`, halves.js:1272), all checked. Both are in the dock, which is on the Itinerary sheet too
  (shell.js:401, checked: every `#/trip/…` route has it). Since the tap-and-Stop build (docs/progress.md, "A tap on Shiori always means
  'I want to talk'; Stop is its own button"), the one-Shiori Stop is that button, and the words here and in the e2e follow it;
  part 4 needs nothing from it.
- **What a Stop keeps:** every spot, piece and set of other places she wrote before it: each is a write or a patch of its own plan file,
  kept with its Undo chip (ui plan.js:292, 326-348, checked), and the pack follows them (§5). Nothing is half-written: a write is one file.
  Undo is per file: it brings the file back as it was before what she changed for the last request (`beforeShiori`, core/plan.js; since 2026-12-24),
  so on an item she wrote before a Stop and again after the button (a piece, then its other places), one Undo takes back the second part; the
  first stays, and Change it's history holds the version from before both.
- **Go on is the button again.** A new line, a new turn: §7's paragraph asks her to read the day's items again as they are, move her own
  spots with what moved, and do only what is missing or out of date; the walk's step 4 (since the real check of 2026-12-08) keeps a piece
  unless it names a time or an item that changed, and then patches it. Her earlier look-ups are still in the conversation, unless a
  summary has cut them, so going on mostly re-reads rather than re-searches **(my reading)**.

### 2.3 No stored state, and what that costs

RULES #2: the job keeps nothing of its own. Which day, and what is done, are read from the plan files and her conversation, which exist
already. What each case costs the traveller:

| Case | What happens (code checked unless marked) | What the traveller does |
|---|---|---|
| A Stop (the dock's tap; with two halves, the sign's Stop) | The turn ends; what she wrote stays (§2.2) | Taps the button again |
| Another conversation opened mid-job | "Shiori was in the middle of something. She picks it up when you come back." (loop.js:2508-2517; docs/limitations.md, "A turn stops when another conversation is tapped"); back in the trip, a restart turn takes it up, told her turn was cut off (loop.js:874-888); whether she finishes the day then is the model's, not measured | Nothing, or the button again if the day isn't whole |
| The phone locked by the side button, or another app on screen, the page suspended, not ended **(my reading)** (auto-lock doesn't lock it while she works, with the setting on: §4.3, not yet checked on a phone) | iOS stops the page; a request in flight comes back on return, or fails and ends the turn with "Shiori can't reach her model" (and Try again with one Shiori) **(my reading: WebKit's handling of a suspended page's request is not measured)**; `away()` cuts only her add-on (loop.js:1576-1581) | Nothing, or Try again, or the button |
| iOS ends the page, or a reload or an update of annai, mid-job | At the next open of the trip a restart turn takes it up, told her turn was cut off (loop.js:847-889; Spec §6.7; docs/limitations.md, "A reload in the middle of annai's own turn is finished later", whose Why says a reload takes every unfinished turn up); whether she finishes the day then is the model's, not measured | Opens annai; the button again if the day isn't whole |
| Spend per day reached, or a Steps per wake they set | The budget's card (budgets.js `budgetStop`, `budgetWords`); what she wrote stays | Raises it, or the button tomorrow |
| No connection | Her call fails at once: "Shiori can't reach her model", "This device is offline." (fallback.js:107, 196, 779-780) | The button once online |
| Two devices | Each keeps its own copy of the trip (no sync: docs/progress.md, "Backups as a sync between two devices", not started); nothing of the job is stored to disagree | Prepares on the device they will carry |

A restart is one of annai's own turns; since the user's U282 (2026-12-06) it has no step limit of annai's, as no turn has (§3.3). Before, it
stopped at 50 model calls, as a turn nobody watched.

A job record (which day, which items done, running or stopped) would add a state every case above must keep right, a reader to resume
from it, and rules for when it and the plan disagree (a stop after which the traveller edits the day). The plan already says what is done.

## 3. The step limit

### 3.1 What the code does (checked)

- **Since the user's U282 (2026-12-06), no turn has a step limit of annai's:** `budgetStop` (budgets.js) ends a turn only at a Steps per
  wake or a Spend per day the traveller set, whoever began the turn. Before it, `UNWATCHED_STEPS = 50` ended a turn nobody watched (one no
  wake of the user's began or joined: a reminder, a watch, a plugin, Kokoro's review, a restart) while Steps per wake was empty; U282's own
  build (unwatched-out-next) took the 50 out, with the `watched` mark that fed it.
- With two halves, a line of the traveller's reaches Kokoro as `kind: 'user'` (halves.js:341 marks every msg.user Koe writes `split`; :1481
  wakes Kokoro with it). The tests pin a user's message running 60 calls with no card, a user's message through Koe giving Kokoro a turn
  past 50, and, since U282, a turn nobody started running past 50 too (test/unit/agent-budgets.test.js).
- A restart takes up a turn cut by another conversation opened mid-job (`#paused` marks it, loop.js:2508-2517; the restart wake, :874-888)
  or by a page that ended (a reload, an update of annai, iOS ending it: :847-889).
- **Forcing a tool call ends early** (`FORCED_STEPS = 10`, loop.js:191-192, 2697-2717): a request asks the model for a tool call only until
  she has reached the traveller (a line of hers shown or said) or told the other half (`#facts.told`, set at her first `tell_koe`, :3316), and
  for 10 forced calls at most (Koe, in Classic while it owes the user, is the exception: forced until it reaches them, bounded by its cue;
  loop.js:2698, 2713-2714). After that she may answer in words, which ends the turn (:2874-2878; she is asked once more only while she still
  owes the traveller an answer, :2631-2644). One Shiori loses forcing at her first line to the traveller or at her 10th forced call (the skill
  asks for no line as she starts, §4.2; in part 4's real check on the substitute model her first line came at her last call); Kokoro at her
  first `tell_koe`, which her instructions ask for as she starts something the user waits for (koe/instructions.js:73). A day took 5 to 22
  calls in parts 1 and 3's checks (§3.2), up to 42 in part 4's (cell E, from 10:00; §3.3), so a long day's turn can end in words, part-done, with no cap reached:
  the likelier way a long day ends part-done **(my reading; part 3's first check: she stopped after the first stop on 2 of 6 days,
  docs/progress/plan-ahead.md:385)**.

So the button's line, like "prepare tomorrow" typed today, makes a turn with **no step limit of annai's**. The draft's premise ("a turn nobody
watches") held for the job only in a restart (§2.3), and since U282 a restart has none either.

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
check she stopped after the first stop on 2 of 6 days, so its counts are low ones for a day prepared whole; in its third, she covered 21 of
24 stops with other places, and her closing sentence named the gaps 0 of 2 times (docs/progress/plan-ahead.md:492).

### 3.3 The number for this job: none, and since U282 none for any turn

- **The job's turn gets no cap of its own.** RULES #11: "No limit until there is a problem: a cap goes in when something real needs it, never
  in advance." The traveller is there and can stop it, as for anything they type; what bounds any turn still bounds it: the
  Stop, the stuck check (Spec §6.6), Spend per day and Steps per wake when they set them, and the skill, which walks
  the day's items once. A day of a cloud model took 5 to 18 calls in parts 1 and 3's checks (§3.2, a "move lunch" turn included in part 1's),
  and up to 42 in part 4's long day on the substitute model (below).
- **No 50 for annai's own turns either, a restart included** (the user's U282, 2026-12-06: "Take it out (Recommended)", on Q-CH; its own
  build, unwatched-out-next). Until then a restart (another conversation opened mid-job, a reload, an update, iOS ending the page: §3.1),
  which takes up only what the cut turn left, stopped at 50 calls with the step-limit card's "something she was doing on her own" words,
  and this section kept that, not an issue on any day measured. What the user had to go on: every measured day under 50, the local model's
  22 and part 4's real check's largest run, cell E's "today" (the button on today's tab at 10:00, the day's start and breakfast past), 42
  calls on the substitute model, 29 of them file reads, a fresh tap, not a restart; cell A's (the whole day, one tap) 30 at most; no restart
  measured. Their revisit: a trace showing a turn nobody started running long.
- **A day ended part-done by forcing (§3.1): no design change now.** It keeps what she wrote; the skill's "## After" asks her closing words
  to name what is left (a meal or stop left without other places: named 0 of 2 times in part 3's third check, §3.2, and on 0 of 9 part-done
  days in part 4's real check on the substitute model, so it is now a sentence of its own, a short clause for each: §7; the named model's
  rerun measures it); the button again goes on (§7). Part-done days often were to be a design question for the main session. Part 4's real
  check, on the substitute model, found them often, none of them ended by forcing: no day whole after one tap by §3.4's bar (0 of 16: no run
  looked along all four drives), 9 of 16 with a meal or stop left without other places, and every turn ended with her closing line, none in
  words. The main session's answer (2026-12-06): no design change; the skill's lines instead (this "## After" sentence and the second ask's,
  §7), and the named model's rerun counts the days whole again, the drives included (§7).

### 3.4 What the real check measures for it

A long day, on one Shiori and on two halves (§Tests, "Real things"): model calls, look-ups, wall time, input, cached and output tokens and
annai's own cost figure per day; the largest run's calls (§3.3). **The pass bar of a run:** prepare-a-day loaded on the
button's line, and **the day whole after one tap**: every drive looked along (a look-up between its two stops), each stop's piece and each
meal's and stop's other places where the skill asks for them, or a gap her closing words name. Each run also records where its turn ended
against its 10th forced call and its first `tell_koe` (one Shiori: her first line to the traveller). The main session reads the largest run's
calls over every cell (in part 4's real check, on the substitute model, cell E's "today" 42 and cell A's largest 30; since U282 no count
changes a limit, §3.3) and the count of days whole after one tap per cell (Open question 1).

**The bar since the user's U312 (2026-12-08):** no meal, and no stop with an end, is silent (the known limitations of §4.1 aside, and a meal
or stop with no start time or no place, which `prepares` doesn't ask: Call 17), and one more tap asks for exactly what is missing; the day whole after one tap stays a count reported to the user, no longer the bar. The design check of 2026-12-08 found the old bar the wrong
one to gate on: "every drive looked along" leaves no trace when nothing was worth a word (half the runs failed on it, and no route touches
it), the parts cost differently on the day (other places on a meal, costly if missing at a closed place offline; a drive not looked along, a
quieter drive), and "whole" was this spec's reading (Call 12), not the user's words; what hurt was the silent gap (named on 1 of 16 gap days
over three rounds). annai now works out what each meal or stop still lacks from the plan (`lacks`, §4.1) and says it in three places: her
write's result (§7), the Itinerary's marks (§4.1) and the button's line (§2.1). The real check after it counts, per day and item, the marks
left after one tap (meals 0), how many items her write's note sent her back to fill before her closing, false claims in her closing (0),
what a second tap fills and names as looked for and not found, and items changed unasked (0); drives and spots apart.

## 4. On the screens

### 4.1 The Itinerary's button (src/ui/screens/plan.js)

- **Where:** at the top of a day's panel, before its timetable, drawn by `show(tab)` (ui plan.js:111-120 as built): the button, and under
  it its one line (`sub`). On today's tab it sits below today's top (where you are, Driving). One button per day: a day is what the skill
  prepares, and what the traveller previews.
- **When it shows:** on a day's tab that has rows, from today on (`tab.key >= today`, new code: the keys are plain dates, ui plan.js:118 as
  built), where annai's own dock is there to send in (`canAsk(ctx)`, composer.js:202, checked; a plugin's dock has no box to ask in, as for
  Ask Shiori about this). Not on the "No time yet" tab (its key is empty), and never in "Not on a day", a section above the tabs, not a tab
  (ui plan.js:157-159 as built). Not on a past day: there is nothing ahead to prepare. The same label always: a day not prepared, partly, or
  whole; she goes on from what is written (§7; the named model's rerun measures it).
- **What it does:** §2.1. The button is a plain button with no state: a second tap while she works sends the line again, which joins her
  turn (§2.1's readings) or starts the next, and the skill's sentences make it harmless (she keeps what is written). A tap while she waits on
  an answer (her question, or a wait) becomes her answer, as any line typed then: the tool's result reads "The user chose: Please prepare
  Fri, Apr 2 for us." (loop.js:1155-1161, 324-327, 3959-3965, checked), and the turn goes on as the turn it is **(my reading: she reads it
  as the traveller moving on to the day; nothing is lost)**: one the traveller began, or one annai began that she waits in (a reminder, a
  restart, her add-on), each with no step limit of annai's since the user's U282 (2026-12-06; before it, such a turn of annai's kept its 50:
  the final review's probe stopped one at 50, with the step-limit card). No rule of its own, and no code change.
- **What a prepared day still lacks is marked** (the user's U312, 2026-12-08, §2.1's words): on a day where any plan item carries a piece or
  other places (`gapsShown`, core plan.js; a day with other places alone is one, though `stopNumbers` numbers a day on a piece alone and stays as
  it was), a row a plan
  item stands for that `lacks` names (core plan.js) shows "Nothing to say here yet" where its piece's line would be, and "No other places"
  where "N other places" would be, a quiet amber line each (class `gap`). `prepares(item, booking)` says which items are asked for their piece, as
  the skill's step 4 asks, booked or fixed or not: a meal ("meal" or "restaurant"), or a stop with an end; each at a time, with a point; never a
  spot (step 4 also asks a piece for each spot, but the pick's "each meal or stop" and the design leave spots out: she writes one with its piece),
  a stay, a car, a flight, train, ferry, bus or coach, or an all-day item (the word "all-day", as the Plan's rows read it). The kind is the item's
  as every reader reads it, `kindOf(item, booking)` (the Plan's rows and the reminders': its own word when the table knows it, else its
  booking's), so a flight, a stay or a car with no kind of its own on its booking is that booking's (but one on a flight's, train's or ride's
  booking that starts before it leaves is an ordinary stop), and a dinner with none on a restaurant's is a meal. `lacks(item, booking)` is `{ piece, others }` for such an item still without its piece, or, when it is neither fixed nor booked
  (step 5), its other places (an entry with a title), else null. Pure, from the item and its booking alone, asked of the item as stored and of the
  row's booking (null for none, and for an item that is another thing than its booking, as `kindOf` reads it; renderPlan holds the plan's items by
  path, because a set's start row is drawn without its end: asked of that row, a stop that ends after midnight or on another day would read as a stop
  with no end, where her write's result names a gap): no stored state, so "looked, found none" can't be told from "never looked", and three known limitations
  come with it (docs/limitations.md: a drive Shiori didn't look along is never shown as a gap; a meal or stop where she found nothing stays marked,
  and is asked for at each tap; a stop with no end time isn't marked). A meal is known by its kind, "meal" or "restaurant": "meal" is the skills'
  word (plan-a-trip's kind line says a meal's kind is "meal", a rental car's "car"; prepare-a-day's step 3 names "meal") and "restaurant" the app's own (a
  restaurant booking's kind, which an item with none of its own takes; no list of words in the code: it couldn't cover her languages). A word of
  her own the table lacks ("rental car", "taxi", "lunch") on an item that links no booking is read as an ordinary item, which `prepares` can't
  tell from a stop: the two Deferred kind entries in docs/limitations.md say so. A day nobody prepared marks nothing: every row
  of it would be a gap. The marks are drawn with the rows, over or not; the button's line (§2.1) names only those still ahead.
- **On a part-prepared day the button's line says what is missing** (U312, "on the button of a part-prepared day ("Still missing: ...")"):
  the same sentence the tap adds (§2.1; one function, `stillMissing`, for both), in the screens' language, then "Keep annai on screen until
  Shiori is done." (its second sentence, U272), in place of "Shiori adds spots on the way, …", which says what the tap does; any other day keeps
  that line as it was.
- **Nothing else changes on the Itinerary:** the numbers, piece lines, "Not heard", "N other places" and Undo chips are parts 1 and 3's; they
  are the day's progress, read whenever the Itinerary opens and, while it is on screen, again once the app is idle after a change to them,
  whoever made it (§2.1).
- **The words, in four languages** (U312; drafts, for a native re-read, as §4.4's rows were): `{0}` and `{1}` are item names, a list joined
  as the screens' language joins one (A、B, A、B和C); the line's second sentence joins the first with no space in Japanese and Chinese.

| English (source) | Japanese | Chinese (Simplified) | Chinese (Traditional) |
|---|---|---|---|
| Nothing to say here yet | ここでの案内はまだありません | 还没有讲解 | 還沒有導覽 |
| No other places | ほかの候補なし | 还没有备选地点 | 還沒有其他選擇 |
| Still missing: what Shiori says at {0}; other places for {1}. (the traveller's line, `asUser`; the button's line in the screens' language) | まだ案内がないのは{0}です。ほかの候補がまだないのは{1}です。 | {0} 还没有讲解，{1} 还没有备选地点。 | {0} 還沒有導覽，{1} 還沒有其他選擇。 |
| Still missing: other places for {0}. | ほかの候補がまだないのは{0}です。 | {0} 还没有备选地点。 | {0} 還沒有其他選擇。 |
| Still missing: what Shiori says at {0}. | まだ案内がないのは{0}です。 | {0} 还没有讲解。 | {0} 還沒有導覽。 |
| Keep annai on screen until Shiori is done. (after it, on the button's line) | 準備が終わるまで、annaiを画面に表示したままにしてください。 | 准备完成前，请让 annai 一直显示在屏幕上。 | 準備完成前，請讓 annai 一直顯示在螢幕上。 |

  The terms are §4.4's: 案内 / 讲解 / 導覽 for a piece, ほかの候補 / 备选地点 / 其他選擇 for other places; the zero line in Japanese is the count
  line's own shape (ほかの候補#か所, ほかの候補なし); the traveller's sentence is said as a note they add, in です・ます in Japanese, not as a
  heading with a colon, with the topic first, in two sentences (まだ案内がないのは…です。ほかの候補がまだないのは…です。), so the list's 、 and a clause's 、 don't run together, and because a list of titles joined with 、 that holds で
  (「港まつり、ハーバーグリルで夕食での案内と、…」) cannot be parsed before a trailing での案内と (the final review's suggestion, 2026-12-08; no native
  re-read of the rows has been done in place; both clauses say まだ, as the single-kind lines do). The Chinese lines put a half-width space after
  each placeholder, before Chinese (the catalog's convention for title and name placeholders, snj02s and cjb6wo; zh-style.md rule 7 gives the space only to Latin or numeric values, so a Chinese title takes it too). The
  Japanese mark says ここでの: 案内 alone can read as directions, on a screen with Directions and Driving (the review of 2026-12-08). The Chinese zero lines say 还没有 / 還沒有 as the button's line does: 沒有其他選擇 alone reads first as
  the saying "had no other choice". The English line says "what Shiori says at", as the item's "What Shiori says here" does: "what to say"
  could read as the traveller's own words, and "what she says", in the line the tap sends to a model that is told it is Shiori ("Please
  prepare Sat, Apr 3 for us. Still missing: what she says at …"), reads as a third person (the re-review of 2026-12-08); a semicolon joins the
  two kinds, so a long first list doesn't run into the second clause. The Japanese and Chinese lines have no pronoun, so the change to the English
  pronoun doesn't reach them. "Keep
  annai on screen until Shiori is done." is the second sentence of the button's line (§4.1's table), word for word in English, and names Shiori because
  after "Still missing: other places for Tea at Test Tea House." a "she" has no one it stands for (the re-review of 2026-12-08, round 2); in
  Japanese and Chinese it gains "準備が" / "准备" / "準備": after a list of what is missing, "until it's done" alone doesn't say what is
  finishing, as it did after the sentence naming Shiori as the one preparing.

### 4.2 While she works

- **The conversation:** the traveller's line, her lines as she sends them, her closing words; no tool cards (the conversation shows her lines,
  not her calls: talk.js:35, checked). With two halves, Koe's word as it passes the line on, and Kokoro's short line on what she is doing and
  again when it is done ("When you start something the user waits for (saving a note, changing the plan) … first tell Koe in one short line …
  tell it again once a tool's result says it's done": koe/instructions.js:73, checked). One Shiori has no such line: in part 4's real check on
  the substitute model nothing reached the traveller until her closing words, at her last call (the median of cell A's timed runs: 209 s), and
  meanwhile the sign's "Thinking…" beside its Stop is the job's progress (Open question 1, (a)). A line as she starts was tried and taken out
  (§7): with voice on, a `speak` listens after it (instructions.js:15, checked) unless her next call is `wait`, or `ask` with no tap that cut
  her line (for Koe, any later `wait` or `tell_kokoro`; loop.js:2893-2895, 3900, checked), and a `speak` that hears nothing, with no call
  after it in her reply, ends her turn (loop.js:3907-3908, checked).
- **The dock:** the sign "Thinking…" beside its Stop, one Shiori or two halves (loop.js's workWords, halves.js's state; dock.js:320-331). That is the job's progress and its Stop.
- **The Itinerary** opened meanwhile shows what is written so far, drawn as it opens, and is drawn again once the app is idle after a change
  to its plan, a booking or the trip's record, whoever made it, so it shows what she wrote without being left; not while a press is on
  (§2.1).

### 4.3 Locked, away, a failure, no connection

All of §2.3's rows: nothing new is drawn for them. The line under the button is the one new word about it: "Keep annai on screen until
she's done." (on a part-prepared day, "… until Shiori is done.", §4.1). It says on screen, not open: behind another app or with the phone locked, annai is still open, and the job pauses **(my
reading, until the phone check: §2.3, Known limitation 1)**.

**The screen held on while she works** (the user's U272, 2026-12-06, Open question 2's answer, "Hold the screen on (Recommended)", its text as
relayed by chief: "while a turn you started runs, …"; built in plan-ahead-4-next for her turns, housekeeping, waits and wakes, whatever
started them, wider than the pick's words: as built, the user's U281 (2026-12-06)). The existing keep-awake
(src/ui/wake-lock.js `keepAwake`) held the screen wake lock while GPS is on, annai is on screen and the setting is on; it now holds it also
while Shiori is at work (`Halves.atWork`, halves.js:477), whatever GPS is doing, and lets it go when that ends, as it does when GPS goes off.
"At work", as built:
- **Either half runs** (`Agent.runs`, loop.js:1680: a turn or housekeeping runs, or wakes wait; not `busy`'s checks around them, a wake's
  budgets being read, a stopped line being written, a reminder's entry, which end with no state of hers to tell of it: counted, a Stop while
  their line still gathered, or a wake its check dropped as her turn ended, left the screen held with nothing running, the re-reviews' F1
  and R1): a line of theirs typed, tapped or heard, Prepare this day's tap among them; with two halves Koe's turn, Kokoro's behind it and
  Koe's own later turn saying Kokoro's answer, with no let-go between (each next wake is queued before the turn before it ends); and her own
  work: a reminder's or a watch's wake, a plugin's, a recap asked aloud, files handed in, Let Shiori merge, a restart's take-up of a cut
  turn, her warm housekeeping, and Summarize now and Start fresh while they run (loop.js:2006, 2079).
- **Not while that half waits on her question's card:** it waits with no time limit (loop.js:3651, `#waitFor(call, 'ask', 0)`, and :3930 for
  one asked aloud that heard no answer; the state `waiting` with `wait: 'ask'`), so holding the screen for a card left unanswered would keep it on
  until they came back; their answer holds it again. Her timed wait for their turn (`wait`, 1 to 600 seconds) holds it: she goes on after it. In a
  Koe · Realtime session no call waits on a card: her question is shown and her call returns at once (loop.js:3647; Kokoro's comes to Koe
  as a note), and the open session holds the screen, so this exception doesn't apply there.
- **Koe · Realtime: a session is open** (`Halves.sessionOpen`: opening or open, whoever opened it), whether anything is said or not, until it
  closes: after its quiet spell with no exchange, re-armed at each one (Settings → Voice, 30 s by default: koe/live.js:282, 541; the re-arm,
  koe/live.js:2219-2222), or, for one opened without a tap or typing (a reminder, a note, the page back in view: koe/live.js:1310), 8 s after
  her words while nothing has been said back (`LIVE_ANSWER_S`, koe/live.js:126, 427; its first exchange turns the quiet spell on, :1789-1790).
  Kokoro's wake on what Koe answered is queued as her line is written, so the close leaves no gap.
- **A reminder repeating every few minutes may keep the screen on while annai is on screen,** where auto-lock is longer than the gap
  between her turns **(not checked on a phone)**. An `every` watch (1 to 1440 minutes, with GPS
  on or off: triggers.js `EVERY`) wakes her at each interval, and each of her turns holds the screen. If the phone restarts its auto-lock
  count when the lock is let go **(not checked)**, one whose interval is no longer than auto-lock plus her turn wakes her again before the
  screen goes off, for as long as it repeats: at the iPhone's default 30 s auto-lock, none (a 1-minute reminder would need a turn of over
  30 s); at 5 minutes, one every 1 to 5 minutes. The setting off stops it. Nothing else wakes her on a schedule in a quiet hour with GPS off:
  warm housekeeping runs at most once after a stretch of conversation, 45 s before the cache expires (with the 1 h cache, the default where
  the model offers it, long after any auto-lock but Never; with 5 minutes, it lands on screen only with auto-lock of about 4 minutes or
  more, once); Kokoro's review comes only after a new line in the conversation; a one-off reminder adds her turn, and up to one auto-lock
  after it, only if it comes while the screen is still on; none of the shipped plugins wakes her.
- **What else holds it, wider than "working" may read:** a Koe · Realtime session while it is open, talking or quiet (above), her warm
  housekeeping (one summary call), and a timed wait of hers (up to 600 s), in a turn nobody started too (a reminder's turn that says
  something and waits for their answer). Each ends by itself; the setting off stops them all. **Held too since watch-mem-next, 2026-12-07**
  (which closed the Deferred entry "A recap written from its own screen isn't held by the screen-on setting"): a recap written from its own
  screen ("Write the recap" or "Write it again"), a model call of that screen's (`writeRecap`), not a turn of hers, through the keep-awake's `during`
  (src/ui/wake-lock.js), until it is written, fails, or is stopped as the screen is left; before, with GPS off, auto-lock could stop a write
  whose status says "This can take a minute".
- It keeps only auto-lock away: the side button or another app still stops the page (Known limitation 1), and the browser may refuse the
  lock (wake-lock.js:46; a browser may on low battery, for one: not seen here) or let it go; it is asked for again at the next change Live
  tells of (GPS on or off, each new position while GPS is on, annai on or off screen, and others: a GPS failure, the connection), of her
  work (each half's state change, and each change of the live session's state: opening, open, closed; not each piece of her words) or of a
  screen's job (its start and its end, `during`: a recap's write), one request per change and none on the release itself; a change while a
  request is still pending asks nothing more, and if that one is refused, the change after it asks again; one granted after her work or the
  job has ended is let go at once (wake-lock.js:51). Whether the installed
  app on an iPhone holds it is the Spec's device check "wake lock in the installed app" (§18), now with GPS off too (§Tests, the user's
  phone).

The setting keeps its key (`live.keepScreenOn`, on unless turned off) and its place (Settings → Voice, under GPS); its words and the note
under it say both cases (§4.4). No new state is stored: the lock follows `want()` as before, now `(GPS on or atWork or a screen's job
running) and on screen and chosen`, read again at each 'atWork' event, which Halves sends at each half's state change and each change of the
live session's state, whether or not the answer changed, and at each job's start and end (`during`, since watch-mem-next, 2026-12-07).

### 4.4 Words, in four languages

Three new strings (l10n/ja.tsv, zh-Hans.tsv, zh-Hant.tsv, and the .json each makes; the strings check passes), as the native re-read of
2026-12-06 left them, with "on screen" in the line under the button (fix round 5) and 案内 in its Japanese (fix round 6: the main session's
call, reversing the native re-read's 内容), and the keep-awake's setting and the note under it reworded (§4.3, U272; the table's last two rows);
each row's note says why it reads so. `{0}` is the date as the tab writes it (4月3日(土), 4月3日周六, 4月3日週六).

| English (source) | Japanese | Chinese (Simplified) | Chinese (Traditional) |
|---|---|---|---|
| Prepare this day | この日の準備をする | 为这一天做准备 | 為這一天做準備 |
| Shiori adds spots on the way, what she says at each stop, and other places for meals and stops. Keep annai on screen until she's done. | Shioriが、道中の見どころ、各立ち寄り先での案内、食事や立ち寄り先のほかの候補を用意します。終わるまでannaiを画面に表示したままにしてください。 | Shiori 会加上沿途景点、每一站的讲解，以及用餐和停留的备选地点。完成前请让 annai 一直显示在屏幕上。 | Shiori 會加上沿途景點、每一站的導覽，以及用餐和停留的其他選擇。完成前請讓 annai 一直顯示在螢幕上。 |
| Please prepare {0} for us. (the traveller's line, `asUser`) | {0}の準備をお願いします。 | {0}这天，请帮我们提前准备一下。 | {0}這天，請幫我們提前準備一下。 |
| Keep the screen on while GPS is on or Shiori is working (Settings → Voice; on main "Keep the screen on while GPS is on") | GPSがオンの間とShioriの作業中は、画面を消さない | GPS 开启或 Shiori 工作时保持屏幕常亮 | GPS 開啟或 Shiori 工作時保持螢幕開啟 |
| The chip on the dock turns GPS on and off. Keeping the screen on uses more battery, and a reminder that repeats every few minutes may keep it on while annai is on screen. This only keeps auto-lock away: locking with the side button, or another app on screen, still stops annai following where you are and pauses Shiori's work, as any lock does with this off. (the note under it; on main "… uses more battery; without it, a locked phone stops following where you are.") | ドックのGPSボタンでGPSのオン/オフを切り替えられます。画面をつけたままにするとバッテリーの消費が増えます。数分ごとに繰り返すリマインダーがあると、annaiが画面に表示されている間、ずっと自動ロックがかからないことがあります。この設定で防げるのは自動ロックだけです。サイドボタンでロックしたり、ほかのアプリに切り替えたりすると、オフでロックしたときと同じく、現在地を追えなくなり、Shioriの作業も一時停止します。 | 底栏的 GPS 按钮可以开启或关闭 GPS。屏幕常亮会更耗电。如果有每隔几分钟重复一次的提醒，只要 annai 显示在屏幕上，手机就可能一直不会自动锁屏。此设置只能防止自动锁屏。按侧边按钮锁屏或切换到其他应用时，仍会停止追踪你的位置，Shiori 的工作也会暂停，就和关闭此设置时锁屏一样。 | 底部列的 GPS 按鈕可以開啟或關閉 GPS。螢幕保持開啟會比較耗電。如果有每隔幾分鐘重複一次的提醒，只要 annai 顯示在螢幕上，手機就可能一直不會自動鎖定。此設定只能防止自動鎖定。按側邊按鈕鎖定或切換到其他 App 時，仍會停止追蹤你的位置，Shiori 的工作也會暫停，就和關閉此設定時鎖定一樣。 |

The terms follow the app's: ほかの候補 / 备选地点 / 其他選擇 for "Other places" (part 3), 道中の見どころ for a spot (its kind, "Along the way"),
案内 / 讲解 / 導覽 for a piece (as the conversation calls one: the piece's card, 「Shioriが用意した案内」), and "on screen" as the app's other
lines say it (画面に表示されている, 显示在屏幕上, 顯示在螢幕上). The re-read's other choices: the Chinese button 为这一天做准备 / 為這一天做準備
(a day isn't a natural object of 准备), the Chinese line 准备一下 with 提前 ("ahead"), not 准备…的行程 (which reads as making the itinerary),
and Shiori the subject of the Japanese line. Its piece is 各立ち寄り先での案内, with no verb of its own (案内 is itself what is said; 話す案内 is
not how it's put), as the Chinese 每一站的讲解 / 導覽; the re-read had kept 内容 over 案内 (which can read as directions), and fix round 6 took
the app's word, so a piece is called one thing on every screen (the main session's call, 2026-12-06); the final re-read's native reader
found 「各立ち寄り先での案内」 natural (での reads "given there", not road directions). Reused, not new: "That conversation
didn't open".

The setting's row: "is working" covers her turns, housekeeping, waits and wakes, whatever started them (§4.3; and, since watch-mem-next, 2026-12-07, a recap
written from its own screen); a card waiting for them is no work of hers, and the row says nothing of the side button, as the setting only ever kept auto-lock
away. Its terms: ja 作業中, the dock's for her at work ("Working on …", 作業中…), in Shioriの作業中は with the comma after both conditions and the
switch's plain 画面を消さない kept; zh 工作, as the Shiori screen's "Working" (工作中, shiori.js:20), Shiori 工作时 / 工作時, with one 时 / 時 covering both
conditions and 保持屏幕常亮 / 保持螢幕開啟 kept from the switch before (the native re-read of fix round 7). The note's row says the cost the widening may
bring (§4.3), that the setting keeps only auto-lock away, and that the side button or another app still stops her as any lock does with it off
(the round before said only what "off" does, which read as if "on" kept a lock away): リマインダー / 提醒 as the glossary's reminder; "on screen" as
the app's other lines say it (annaiが画面に表示されている / 显示在屏幕上 / 顯示在螢幕上); auto-lock as iOS names it (自動ロック / 自动锁屏 / 自動鎖定); "pauses" as 一時停止 / 暂停 /
暫停; the side button as Apple names it (サイドボタン / 侧边按钮 / 側邊按鈕); another app as the app's microphone lines say it (ほかのアプリ as the Japanese of "no
other app is using it", voice.js:117; 其他应用 / 其他 App as the Chinese of "Another app is using it", mic.js:20); the English colon as 。 in Chinese
(zh-style rule 1); its last sentence names the setting, "This only keeps auto-lock away" (この設定で / 此设置 / 此設定, as do1m5o's "this setting" (この設定
/ 此设置 / 此設定); "It", and オンでも / 开启后 / 開啟後, could be read as the reminder or as GPS on), with the 〜たり form and オフでロックしたときと同じく in Japanese and 仍
for "still" in Chinese (the native re-read of fix round 8), with "as any lock does with this off" put last in Chinese, 就和关闭此设置时锁屏一样 /
就和關閉此設定時鎖定一樣 (the final re-read's native reader: 仍会和关闭时锁屏一样，停止… read as a calque). Both rows stay drafts, in the native re-reads' words, until
someone reads them in place (docs/translating.md). The line under the button stays: it is still true, since with the setting on and the lock
held only the side button or another app pauses her **(not yet checked on a phone)**, and keeping annai on screen is still what makes the job
go on.

## 5. Connection and the offline pack

- **No Wi-Fi wait.** The pack keeps to Wi-Fi only for downloads annai begins by itself; the traveller's Download runs on any connection
  (keeper.js:44, 180-183, checked). The job is the traveller's tap, and its traffic is her requests and look-ups (§3.2's tokens), not a pack's
  downloads; its bytes are not measured. The skill already asks for a connection ("while there is a connection").
- **The pack follows the new stops by itself, as built:** the pack's stops are the plan items with a place (`planStops`, pack/plan.js:95-117,
  checked), never a spot (part 1 §3), never an item's other places (only `item.place` is read); a swap writes the place, so the pack follows
  that. Once a trip has a pack, a change to its plan updates it by itself on Wi-Fi, with annai and that trip open, after the plan has been
  quiet a minute (`QUIET_MS`, keeper.js:29, 231-235, 256-276, checked): a job writing every few seconds is "quiet" a minute after its last
  write **(my reading)**.
- **Part 4 changes nothing there.** A trip with no pack gets none by itself (keeper.js:261, checked: no manifest, no download); the Itinerary
  already says "No offline pack yet." with its link, above the day (ui/offline-pack.js:126-134; ui plan.js:156, checked). The button does not
  start a first download: the pack's first download shows its size before it runs (Spec §11.5), and the pieces and other places need no
  pack (they are plan files).

## 6. Cost

- **Measured:** Opus 5.5, the 3-item day with a "move lunch" turn: $0.53 in English, $1.01 in Japanese (part 1's second check, the runs' own
  cost figures). The free Gemini keys cost nothing; their per-minute and per-day limits are in the Tests.
- **Arithmetic from part 3's third check's median day** (6 items, other places only, no spot: 42K input, 5.5K output, about 130K read from
  the cache: the substitute's tokens), at the prices annai's Gemini provider lists (plugins-official/provider-gemini/annai-plugin.json,
  checked, per million tokens): Gemini 3.5 Flash Lite ($0.30 / $2.50 / $0.03 cached) about $0.03 a day; Gemini 3.8 Flash ($0.75 / $3.75 /
  $0.075) about $0.06, about $0.12 from 2027-01-01 when its listed prices double. A long day costs more in proportion to its calls; the real
  check gives the figure.
- **Nothing shown or confirmed before the tap.** RULES #6: a confirmation is for a click whose loss the operator may not know; the tap loses
  nothing (what she writes has its Undo) and costs what the same line typed costs, which shows nothing before either. An estimate before the
  tap would need a number per model that nothing measures yet (RULES #11). After: Settings → Models → Spending, and per wake in the Trace
  (Spec §6.6). Spend per day, when set, stops the job with its card (§2.3).

## 7. The skill text (skills/prepare-a-day/SKILL.md)

Two changes, each word for word below, as the skill holds them since skill-words-next. A paragraph at the end of "## When", after "When the
user asks, before the day or the drive, while there is a connection: the evening before, or days ahead. For several days, one day after
another." (part 4 added it, a4af082d5; main holds its form after part 4's real check: "A day that already has spots, pieces or other places
(asked again, after they stopped you or after the day changed): read its items again first, as they are now, not as you remember them; keep
what is written and still fits, patch a piece that names a time or an item that changed, and do only the rest. Asked for today: only what is
still ahead."):

```markdown
A day that already has spots, pieces or other places (asked again, after they stopped you or after the day changed): read its items again first, as they are now, not as you remember them. Move your own spots with what moved, and do only what is missing or out of date (step 4). Asked for today: only what is still ahead.
```

"## After", whole, as gaps-next leaves it (the user's U312, 2026-12-08; on main before it: "Your closing never shares a reply with a write.
When the walk's writes are done, `read` again each of the day's meals, stops and spots still ahead, in a reply of its own; once the results
are back, patch in only what steps 4 and 5 still ask of it. Only then tell the user in one sentence what you wrote: name each spot you added,
name the items that have other places and say they are in each item's details, and where to read the pieces: in the Itinerary …", the rest
as below); its last sentence stays as on main, and the unit test pins the section whole:

```markdown
Your closing never shares a reply with a write. A write that gives a piece or other places to an item with no booking says in its result what it still lacks: fill it in with a patch before your closing.
Then tell the user in one sentence what you wrote: name each spot you added, name each item that has other places by its own name, one by one, never as a group, and say they are in each item's details, and where to read what annai says at each stop: in the Itinerary (旅程 in Japanese, 行程 in Chinese). If you wrote nothing, say so. Then name each item still missing what steps 4 and 5 ask of it, and why, in a short clause each: only what you looked for and couldn't find. An item's own place you found closed: say so, and, when it has other places, end by asking whether to switch it to the best of them, by name. When the plan changes later, patch a piece that no longer fits (a time it names, what comes next), or take it off.
```

- **Why "## After" changed again, with code (gaps-next, the user's U312, 2026-12-08, "Name gaps, tap fills (Recommended)", on Q-CX):** the
  look as a sentence was never taken on the named model (0 of 20 runs over its two placements, below), and her write's result said only
  "Patched /trip/plan/x.json." So annai says it: her `patch` or `write` of a plan item (and her `edit`, a whole write of its text) that gives a
  piece or other places ends its result with one sentence when the item, as stored, still lacks the other (`lacks`, core plan.js, §4.1): "It
  still has no other places: patch them in before your closing, or name it in your closing, and why." or "It still has no piece: patch one in
  before your closing, or name it in your closing, and why." (the state and the way out, no step numbers; not on `piece: null`, which gives
  nothing; "alternatives+" gives its entries; a whole write counts as giving only what it changes: its piece and other places count only when
  they differ from the item stored (the guard's `before`; other places compared by value, `eq`, so the same ones with their keys in another order
  are not given), so an edit of a lunch's notes, or a write that moves its time, says nothing (the final
  review: a lunch with a piece and no other places drew "It still has no other places" for a change that touched neither); a write that gives
  one leaves at most the other lacking; a write counts only what it gives, so a whole write that only drops the other places (or the piece) draws no
  sentence, as a patch's `piece: null` gives none (a drop on purpose would draw a nag): the Itinerary's marks and the button's line, which read the
  item as stored, still name the gap; one that gives a piece and drops the other places (or the reverse) names the kind it dropped, as any write that
  gives one names what the item still lacks; nor for an item that links a booking: its
  kind may be its booking's, which the guard, being synchronous, can't read, and the skill gives a booked item a piece only, so a write giving it
  other places is not one the sentence is for; the Itinerary's marks and the button's line, which have the row's booking, still name what it
  lacks). The sentence that had her read the day's meals,
  stops and spots again before her closing went for one that points at that result, and says which writes' results say it (one that gives a piece or other places: a patch of a meal's hours or place
  says nothing of it) and how to fill it (a patch, as step 6 has her change an item already there: the review of 2026-12-08); her closing names each item with other places by its own name, never as a group (two English closings had claimed other
  places for their "meals and stops" that weren't there), and where to read what annai says at each stop, not "the pieces" (two Japanese
  closings said 「ピース」); neither word is quoted in the skill, as a model repeats quoted words (docs/lessons.md, 2026-11-14 "Her words come in
  the user's language"). What it misses: an item she never wrote (the Itinerary's marks and the button's line name it, §4.1, §2.1), and a
  closing in the same reply as her writes (the first sentence keeps them apart). A later piece patch outside a prepare (the traveller's "change what annai says at lunch") draws the
  sentence too; the real check after it counts whether it sets her looking unasked (the design check's Call 6, cell F).

- **Why the paragraph:** the button again is the only "go on" (§2.2), so a second ask must not write a spot twice, rewrite a piece the
  traveller may have read or changed, or look up again what is done. "Asked for today" because the button is on today's tab too, and a
  piece for a stop already behind them is never said. Its first form (a4af082d5: "read its items first, keep what is written and still fits,
  and do only the rest") fell short in part 4's real check (on the substitute model): asked again after a Stop at a later point, she said the day
  was prepared after 1 to 3 calls in 3 of 4 runs, and read it again first in 0 of 4; with lunch moved an hour she never noticed (0 of
  2); with pieces naming lunch's old time she patched none (0 of 2). "## After"'s "When the plan changes later, patch a piece that no longer
  fits" did not reach a second ask, so the paragraph says to read the day as it is, and the patch is named: in the paragraph on main, in the
  walk's step 4 since the real check of 2026-12-08 (below), which "out of date (step 4)" points to.
- **Why the sentence in "## After":** in part 4's real check on the substitute model, 9 of 16 days were part-done after one tap, and her
  closing words named what was left in none of the 9: the clause inside the first sentence (part 3's) was passed over, so it is a sentence
  of its own, naming each one. What she wrote takes one sentence and each gap a short clause, so a long list of gaps doesn't make a long
  spoken closing (re-review 3). Where to read the pieces is said once, with the app's word for the Itinerary in each language (the words
  re-read of fix round 4), and "in each item's details" once, of the other places (fix round 6).
- **Skill-words-next's first words** (284c4b4c5, from the named model's rerun, 2026-12-07, and its review's fix round 1): the paragraph
  patched only a piece that named what changed and left the others as written (one run rewrote 3 pieces that named no time), and moved her
  own spots with what moved. The closing named each item still missing what the walk's steps 4 and 5 ask (its piece, its other places)
  after step 7, a look at each meal, stop and spot that patched in what was missing (her closing had named 0 of 15 gaps), and asked about an
  item's own place she found closed instead of switching it (chief's C373).
- **The named model's real check of 284c4b4c5's words** (2026-12-08: the traveller's items changed unasked 0 of 12, the day whole after one
  tap 0 of 6) moved the look out of the walk's step 7 into "## After"'s first line (e99278d06): 0 of 12 runs read an item after writing and
  before speaking (she wrote the day in one batch and spoke in the next reply, or spoke between writes, and twice retried failed patches
  after speaking), so her closing was not to share a reply with a write and was to come after a reply of reads. The piece rule of a second
  ask moved into the walk's step 4 (with lunch moved, one run rewrote all five pieces, three naming no time, and another left one naming the
  old time), so the paragraph kept only her own spots and "only what is missing". A closed place was said and never asked about, so the
  closing was to end on that question.
- **The named model's real check of e99278d06's words** (2026-12-08; cell A's 6 runs and cell F's 2; cell B, cut by the free keys' daily
  limit, not counted): **the look was not taken**: 0 of 8 runs read or listed a plan item after their first write, 0 of 20 over its two
  placements (step 7, then "## After"'s first line). The look as a sentence in the skill is not borne out on the named model; the user's
  answer to Q-CX, U312, changed "## After" with code (above). The day whole after one tap 1 of 6 when a drive counts as looked along with any nearby look-up within 15 km of its line, 0 of 6 when that look-up must also be 3 km or more from both
  ends; other places on stops 9 of 18 (from 0 of 18), on meals 12 of 12; gaps named on 0 of 5 days with gaps, and two English closings
  claimed other places for their "meals and stops" that weren't there; an own place she found closed was asked about by name, 1 of 1.
- **The words after it** (the re-reads of e99278d06, 2026-12-08, with no model run): the look's patches wait for the reads' results and add
  only what is missing (the walk's one patch per item stays), the look reaches only what is still ahead (as an ask for today does), the
  paragraph's "only what is missing" became "only what is missing or out of date (step 4)" (a piece naming an old time isn't missing), "If
  you wrote nothing, say so." comes before the question the closing ends on, and that question only when the item has other places. The
  "## When" block above is the skill's words after them; "## After"'s look went with U312 (above).
- **No line as she starts:** one was added after the real check ("Starting a whole day, first tell the user in one short line what you
  will do.") and taken out after re-review 3 (its S1). With voice on, the line is a `speak` that listens after it; when it was all of her
  first reply and nothing was heard, her turn ended there with nothing written (loop.js:3907-3908; agent-voice-after.test.js:387; the
  probe of re-review 3: one call, then the end), and the traveller would tap the button again. It also ended her forced tool calls at once
  (§3.1). With one Shiori nothing reaches the traveller until her closing words (in part 4's real check on the substitute model, at her
  last call; the median run took 209 s), and the sign's "Thinking…" beside its Stop is the job's progress meanwhile (§4.2; Open question 1,
  (a)). The walk's first line is main's (part 1's real check), with "other places" added since skill-words-next (8c1cf6a12): "Preparing a
  day means writing plan items, pieces and other places; talking about the day is not preparing it."
- **What it doesn't say:** a second ask doesn't check the stored hours again (part 3: hours carry the date she checked them; asked in words,
  she checks again). "Write them all again" is the traveller's to say in words. The drives not looked along (no run covered all four long
  drives) wait for the named model's rerun: step 2 already says "for each drive".
- Part 4 added 345 characters (7,233 before it, 7,578 on main); skill-words-next adds 766 more (8,344 characters, 8,362 bytes), and its
  re-reads left 8,523 characters (8,541 bytes); gaps-next leaves 8,578 characters (8,596 bytes), 55 more than main's, "## After" 14 of them
  (940 characters against 926); the skill is read only
  when she loads it. Her write's sentence adds 94 or 102 characters to a result (93 or 101, and the space that joins it), only on a write that leaves an item lacking. No change to her core
  instructions (instructions.js), the replanning, on-the-day or driving-companion skills, or the skills' manifest description.
- Checked against the real model before merge (§Tests): the named model's rerun, then the two real checks of skill-words-next's words above;
  the words after the second had no real check of their own, nor have gaps-next's (its real check, §3.4, follows the build).

## 8. Her context and Koe's

| What | Carried | Why |
|---|---|---|
| Kokoro's and one Shiori's requests | the traveller's line, once (about 40 characters); nothing in the now block or the system text | point 2: nothing grows every request; the user asked to measure request sizes after plan ahead is done |
| the skill | about 350 characters more with part 4, and about 770 more with skill-words-next (§7), only in a turn that loads it | the same |
| Koe's `<today>` view and instructions | nothing new | Koe passes the line on, as any typed request (koe/instructions.js:27-55, checked) |
| the job's look-ups | stay in the conversation until a summary, as a typed "prepare tomorrow"'s do today; she already marks a finished task (`mark_done`, instructions.js:32, checked) so a summary may cut there | the measurement after plan ahead counts them (docs/progress.md, "Smaller requests"); running the look-ups in `task` helpers so the conversation keeps only their results is a lead for that measurement, not built here |

## 9. Numbers and their reasons

| Number | Value | Reason | Revisit |
|---|---|---|---|
| the job's own step limit | none | no turn has a step limit of annai's (the user's U282, 2026-12-06; Spec §6.6); RULES #11, no cap before a real need; measured days took 5 to 22 calls in parts 1 and 3's checks, up to 42 in part 4's (cell E, from 10:00, a fresh tap; §3.3) | a trace shows a turn nobody started running long (U282's revisit) |
| a restart's limit | none since U282 (was 50, `UNWATCHED_STEPS`, taken out by U282's own build) | as any turn's (above); a restart (a switch, a reload, an update, iOS ending the page) does only the rest of a day; a restart's count not measured (§3.3) | the same |
| forcing a tool call | 10 forced calls, unchanged (`FORCED_STEPS`) | as built: far past any real plan's look-ups before her first word (loop.js:191) | the named model's rerun's days whole after one tap: part-done often was the main session's design question, answered with the skill's lines (§3.3) |
| the button's days | today and later | a past day has nothing ahead to prepare | — |
| a Wi-Fi wait | none | the traveller's tap, as their own Download (keeper.js:44) | — |

## 10. Not in part 4

A job record, a progress bar or count of the job's own, a Stop of the job's own on the Itinerary, a step limit of the job's own (Open
question 1); a new rule for a restart of a job
(§3.3); a change to forcing (§3.3); preparing several days or the whole trip in one tap (the skill does "one day after another" when asked in
words); a first offline-pack download from the button; a cost estimate before the tap; clips (part 5); the tap and Stop button (their own
build).

---

# Known-limitation drafts

For the main session to ask about; it is not written into docs/limitations.md before the user's or chief's OK.

### 1. Prepare this day goes on only while annai is on screen
- **Kind:** known limitation: the user's limit (a), accepted 2026-11-30, "pieces, GPS and her voice only with annai in front, passed pieces
  waiting in the list", applied to preparing a day. It falls short of point 4 (2026-11-29): "… and can work async ( in the background ) to
  the user as well."
- **What the traveller sees:** after a tap on Prepare this day, Shiori works only while annai is on screen. With the phone locked by the side
  button, or another app on screen, she pauses; auto-lock doesn't lock it while she works, with "Keep the screen on while GPS is on or Shiori
  is working" on, the default (§4.3). Back in annai she goes on, or a tap on Prepare this day again does (except while Koe is talking, the conversation's
  note "Shiori can't reach her model" also offers Try again until something newer is in the conversation: src/ui/screens/talk.js:575). If iOS
  ended annai meanwhile, a restart turn takes the job up the next time the trip opens, told her turn was cut off (as the approved "A reload in
  the middle of annai's own turn is finished later"), with the screen held on while it runs; whether she finishes the day then is the model's,
  not measured. What she wrote before stays: each write is a file of its own, with its Undo (§2.2). With the setting turned off, or the
  browser refusing the wake lock (wake-lock.js:46; a browser may on low battery, for one: not seen here), auto-lock pauses her
  too. The setting holds the screen on for more than this job: her turns (a timed wait in one included, up to 10 minutes), her housekeeping
  and her wakes, whatever started them, and a Koe · Realtime session while it is open, talking or quiet (until its quiet spell, 30 s by
  default, after its last exchange; for one a reminder, a note or the page back in view opened, 8 s after her words while nothing has been
  said back), and a recap while it is written from its own screen (§4.3, since watch-mem-next, 2026-12-07). So a reminder repeating every few minutes may keep the screen on while annai is
  on screen, where auto-lock is longer than the gap between her turns; turning the setting off stops that. The line under the button says to
  keep annai on screen until she's done. **None of this is checked on a phone yet:** that an iPhone stops a page it doesn't show, that the
  screen stays on while she works, how she goes on back in annai, and whether a repeating reminder keeps the screen on.
- **Why:** an iPhone stops a web page it doesn't show **(my reading: WebKit's suspension of a page out of sight, not measured on the
  user's phone; the phone check)**, and a web page can't keep the phone from being locked by its side button or sent behind another app;
  annai keeps no job of its own to resume (RULES #2): her conversation and the plan are what she goes on from.
- **Revisit when:** the user's phone check shows a job lost at a lock more than now and then, or that the wake lock doesn't hold in the
  installed app (then auto-lock pauses her too, and this entry says so).
- **Approved:** 2026-12-06, the user's U272 pick, "Hold the screen on
  (Recommended)", its text as relayed by chief: "while a turn you started runs, in the existing keep-awake; its setting's words change in
  four languages; needs a check on your phone that the wake lock works in the installed app; covers auto-lock only: the side button and
  another app still pause it". The hold for her turns, housekeeping, waits and wakes, whatever started them, wider than those words (and
  the reminder repeating every few minutes it brings), is the user's U281 (2026-12-06), "As built (Recommended)", its text as relayed by chief:
  "while Shiori is working on anything: simpler, and nothing she does for you pauses at auto-lock"; written into docs/limitations.md whole.

---

# Every place the change must reach

**Screens**
- src/ui/screens/plan.js: the button and its line on a day's tab (§4.1); the tap (§2.1): the Itinerary's trip opened first when it isn't
  the open one, as `askAbout` does (`openOrTell`, open-trip.js:13-16; composer.js:212-221), then `ctx.agent.send(line, { chose: true,
  scope: id })` and `toTalk` while its trip is the open one; the date by `day(key, true)`, as the tab's label (ui plan.js:62); its header
  comment names the button. No listener of its own: the shell draws it again (§2.1).
- src/ui/shell.js: an Itinerary on screen drawn again once the app is idle after a change to its plan, a booking or the trip's record,
  whoever made it (one bit set from `ws.onChange`, `agent.idle()`, then `redraw()`, §2.1); `holds()` holds a draw nobody asked for while a
  press is on, and the comment above it says so (every such draw: the Itinerary's, `went`, plugins' changes, Driving).
- src/ui/dock-hides.js: `dockHidesWhileTyping` returns `() => pressed`, the press it already follows for the dock (pointerdown to its
  click, or 400 ms after it is up), which `holds()` reads.
- src/ui/base.css: only if the button's row needs a rule of its own (the `acts`, `btn` and `sub` classes exist).
- Not changed: src/ui/today.js (`askIn` and its callers in drive.js).

**The gaps** (U312, §4.1 and §7)
- src/core/plan.js: `prepares` and `lacks` (which items are asked, and what each still lacks, from the item and the booking it links: nothing
  stored) and `gapsShown` (a day is prepared for its gaps when one of its own plan items has a piece or other places; `stopNumbers` is unchanged).
- src/ui/screens/plan.js: `gapOf` (`lacks` of the item as stored and of its row's booking), the marks on a prepared day's rows ("Nothing to
  say here yet", "No other places"; `timetable` and `row`), and `stillMissing` (the sentence under the button and in the tap's line, for the
  rows still ahead).
- src/plugins/files/index.js: `gapNotes`, the sentence her patch's, write's and edit's result ends with (`placeNotes` is the place change's).
- skills/prepare-a-day/SKILL.md: "## After" (§7); skills/plan-a-trip/SKILL.md: the kind line's "meal" and "car".

**The keep-awake** (U272, §4.3)
- src/core/agent/halves.js: `atWork`, either half's `runs` unless that half waits on her card, or a live session open; its 'atWork' event,
  sent from `#stateOf` at each half's state change and from `#liveChanged` when the live session's state changes, with no memo of the
  answer.
- src/core/agent/loop.js: one getter, `Agent.runs` (a turn or housekeeping, or wakes queued: `busy` without its checks, which end with no
  state to tell of it); `state` is read as it is.
- src/ui/wake-lock.js: `keepAwake` takes the agent; `want()` is `(GPS on or atWork) and on screen and chosen`, read again at each 'atWork'.
- src/app/main.js: `keepAwake({ live, ws, agent })`.
- src/ui/screens/voice.js: the setting's words and the note under it (§4.4), in four languages. Its key and place are unchanged.
- Read and unchanged: the setting's other reader (voice.js, `ctx.awake.available`, `chosen`, `choose`); the shell passes `awake` to the
  screens (shell.js); nothing else reads `keepAwake` or its `onChange`.

**Skill**
- skills/prepare-a-day/SKILL.md: §7's two changes; then `npm run stamp`, so shell.json carries the new file's hash for offline use.

**Words**
- l10n/ja.tsv, zh-Hans.tsv, zh-Hant.tsv (and the .json `npm run strings` makes of each): §4.4's three strings, and the six of the gaps (§4.1's table: "Nothing to say here yet", "No other places",
  the three "Still missing: …" lines, and "Keep annai on screen until Shiori is done."); the native re-read.

**Docs**
- The Spec: §16.2 (the Itinerary: Prepare this day on a day's tab, what it sends and where it lands); §6.6 needs nothing for part 4 (a tap that comes
  as words is the user's message; since U282 no turn has a step limit of annai's, U282's own build); §11.1's wake lock (the setting and both its cases, U272) and §18's device check.
- Part 1's spec, "Part 4" (:81-85): one sentence pointing here, and that the tap is the traveller's line, so the 50 applied only to a restart
  (since U282, to no turn).
- README, "Itinerary and bookings": one sentence after "Prepare a day ahead" ("Or tap Prepare this day on a day of the Itinerary that has
  items, today or later (not with a plugin's dock): the same ask in one tap. Tap it again on a day that already has spots, pieces or other
  places (after a stop, say) and she is asked to go on from what is written. Keep annai on screen while she works."; the condition as §7's
  paragraph puts it; "is asked to" until the named model's rerun measures it, and "or a change" waits for that rerun too: the re-review's
  R2-2), and Known limitation 1's line under the same item (approved by the user's U272 pick, 2026-12-06, narrowed to the side button and
  another app; the hold for her turns, housekeeping, waits and wakes, whatever started them, the user's U281, "As built" (2026-12-06)), as plan-ahead-4-next's hand-back words them.
  From U312 the same README line says what the gaps do: "On a prepared day, the Itinerary marks a meal or stop that still has no piece
  ("Nothing to say here yet") or no other places ("No other places" …), and Prepare this day's line names those still ahead ("Still missing: …"),
  and another tap sends that line, which names what is missing" (fix round 4 added the tap's part; round 5 words the numbering as "the stops of
  a day with a piece", since a day of other places alone is prepared for its gaps and numbers none), and the Known limitation lines of the
  README and docs/limitations.md that name the three (§4.1; the first of them says "nothing still ahead is missing").
- docs/limitations.md: the approved entry (the main session). docs/progress.md: part 4's row (the main session).
- No lessons entry for the first build (the gaps have one: docs/lessons-full.md, "What a prepared day still lacks is worked out from the plan, and said where each reader looks"): no stored format changes, and no module interface changes what it already did (plan.js calls `openOrTell`, `send` and
  `toTalk` as they are). `dockHidesWhileTyping` gains a return value, the press it already followed; its one caller ignored what it returned
  before, so nothing that relied on it changes: an extension, with nothing in its first design to correct.

**Not touched:** src/core/agent/* but halves.js's keep-awake getter and event and loop.js's `runs` (loop.js keeps `FORCED_STEPS = 10`;
budgets.js's `UNWATCHED_STEPS = 50` went later, in U282's own build), src/core/koe/*, src/core/pack/*, her and Koe's instructions and context, plan files' schema, the other skills.

The size budget grows by the feature's own bytes, with its reason, as parts 1 to 3's did. Measured on gaps-next after fix round 5 (`npm run
size`, shipped JS and CSS): 3867.9 KiB against main's 3860.0, so +7.9 KiB (8,085 bytes): src/core/plan.js +3,144 (`prepares`, `lacks`,
`gapsShown` and their docs), src/ui/screens/plan.js +2,981 (the button and its two lines, the marks, `stillMissing`), src/plugins/files/index.js
+1,782 (`gapNotes`) and src/ui/base.css +178 (the marks). The strings (l10n) and the skills' lines are not in that figure. The first estimate
here, "about 1 to 2 KiB" for the button, three strings and the skill's paragraph, left out the gaps (U312) and was low.

---

# Tests

The command: `npm run check` (types, unit tests, size, stamp, catalog, strings), then the e2e specs below with Playwright.

## Unit (test/unit)

- **builtin-skills.test.js:** prepare-a-day carries §7's two changes, word for word ("## After" pinned whole, to the skill's end), and no
  line as she starts (as the file pins the skill's other lines).
- **agent-budgets.test.js:** a tap that comes as words (`send(text, { chose: true })`) runs 60 tool calls with no step card; with two halves,
  Koe passes a `chose` line on and Kokoro's turn runs past 50. (Steps per wake on a `chose` line repeats the typed line's test: dropped in the
  final review's fixes.)
- **wake-lock.test.js** (U272; the real Halves on the scripted model, its calls held by the test, GPS off): a turn on their line, tapped
  (`chose`) or typed, holds the lock and lets it go at its end; the setting off, nothing; off screen, nothing, and back on screen mid-turn
  it is asked for again. Her own wakes hold it too: a plugin's, a reminder's, a recap asked aloud, files handed in, Let Shiori merge. With
  two halves, Koe's turn on their line, Kokoro's behind it and Koe's own turn saying Kokoro's answer hold it once, with no let-go between. A
  restart's take-up holds it. Her question's card lets it go while it waits, still waiting after ten minutes on the test's clock, and their
  answer holds it again; her timed wait holds it. A tap on Shiori, a Stop or the sign's Stop while their typed line still gathers holds
  nothing once it ends, and a wake whose budgets are still being checked as her turn ends, then dropped, lets it go at her turn's end
  (busy's checks are no work of hers: the re-reviews' F1 and R1). A refused request is asked again at her next state change, once; a lock
  the browser lets go of on screen, too, and the release itself asks nothing; one granted only after her turn has ended is let go at once.
  Koe · Realtime, in two tests: a session opened by a tap holds it once, from its open, with nothing said yet, to its close, through
  Kokoro's turn on what Koe answered; one a reminder opened holds it by itself once Kokoro's turn on it is over, nothing let go, until its
  wait for an answer closes it. On the real live engine with GPS off, a reminder repeating every minute holds it for each of her turns and
  lets it go after.
- **plan.test.js** (U312): `gapsShown` (a piece on any item, other places on any item and no piece, both; not nothing, a piece of spaces, an empty
  list, other places with no title, a booking's row; other places alone give it though `stopNumbers` numbers none); `prepares` and `lacks` as a
  table with a booking column: a meal with nothing, its piece, its other places, both, a
  piece of spaces and a list with no titled entry; a "restaurant" in another case; a stop with an end, of a kind annai doesn't know, of an event
  kind; booked or fixed meals and stops asked for their piece and never their other places; never a stop with a start and no end, a stop whose
  end is no time, a spot, a stay, a flight, a ferry, a train, a car, an all-day item with an end, a meal with a name only, no place or no time;
  the kind as every reader reads it: a flight with no kind, or written "transport", a car pick-up with no kind on a flight's booking and a
  check-out with none on a stay's: not asked (the booking's kind); a dinner with no kind and no end on a restaurant's booking: asked for its piece
  alone; a meal on a stay's booking and a "museum" on an event's: their own word and the booking's, asked for their piece alone; an item linking
  a booking the trip doesn't have: a stop; as built, on an item that links no booking, a car written "rental car" or "taxi" (asked as a stop) and
  a "lunch" with no end (not asked).
- **plugin-files.test.js** (U312): her patch, whole write (as an object and as text) and edit of a meal that give a piece or other places
  end their result with the sentence for what it still lacks; none for a write giving both or neither, an empty list, `piece: null`, or an
  item that already has the other; one appended entry counts; a later piece patch draws it too; a whole write (write or edit) gives only what
  differs from the item stored: a lunch with a piece and no other places, written with its time moved, its notes edited or nothing changed, says
  nothing, and one that gives another piece or other places still does. Which items draw it, by kind and booking
  (a fixed stop given other places and no piece: no piece; a fixed or booked meal given its piece: nothing; a car: nothing; an item that links a
  booking, a booked meal or a flight with no kind, given other places and no piece: nothing, since its kind may be its booking's; a car written
  "rental car": asked as a stop, as built). A
  patch that names another place and also gives a piece or other places ends with what the item lacks once the old place's finds went; one
  that gives the place alone ends with the "taken off" line only. Bookings' results unchanged (booking-ends.test.js).
- **builtin-skills.test.js** (U312): "## After" whole, with the sentence on a write that gives a piece or other places; plan-a-trip's kind
  line ("A meal's is "meal", a rental car's "car"; anything else takes a word of your own"), prepare-a-day's step 3 ("a meal's kind is "meal""),
  its step 5 ("that isn't booked or fixed") and its "Other places" bullet (a car among the items that get none).

## End to end (test/e2e/plan-ahead.spec.js)

With a trip of made-up places whose days are today and later, and the scripted stand-in model, at the config's fixed locale (en-US,
playwright.config.js:23), so the tab and the line read the same date:
- A day's tab from today on shows Prepare this day and its line; a past day's tab and "No time yet" don't, nor does the "Not on a day"
  section; a day with no rows doesn't.
- The tap shows the conversation with the traveller's line, "Please prepare <the tab's label> for us." (with Japanese screens and Japanese
  spoken, 「<the tab's label>の準備をお願いします。」); the stand-in's request carries it as the traveller's message; the stand-in writes a spot and
  a piece; the Itinerary, opened again, numbers the day and shows the piece's line.
- Another trip's Itinerary after its open failed: trip A open, opens broken (`breakOpen`, test/e2e/helpers.js, which counts the tries) before
  going to trip B's Itinerary ("That conversation didn't open"); a tap on Prepare this day tries the open again, shows the card again (folded:
  "(2)"), and no line lands in A's conversation.
- The tap's open superseded (F1): the tap's open of B runs and the traveller opens A before it is done; the line is in B's log, none in A's,
  no request goes out, and the screen stays on B's Itinerary (the re-review's A2).
- An Itinerary opened while she works (B1): her write, which comes while it is open, shows once her turn ends, numbered, on the tab picked,
  without leaving it.
- An Itinerary on screen while she is idle, then a line that moves no screen (`window.agent.send`): her write shows once that turn ends, on
  the tab picked, without leaving it (the re-review's R1).
- An Itinerary on screen, a turn that writes nothing, then one that writes a spot, then her rename of the trip (a patch of /trip/trip.json):
  no screen drawn for the first, one for the second, on the tab picked, and one for the third, its new name in the crumb (the design check).
- A mouse press on a row held across the end of a turn that wrote: nothing drawn while it is down; released, the row's details open; back,
  the spot is there (the re-review's A4).
- Stop and go on: the stand-in writes one spot, then waits; Stop stops it; the Itinerary shows the spot with its Undo; the button
  again sends a second line, and the stand-in's next request holds both lines and the spot's write. With two halves (Koe on the stand-in, as
  koe.spec.js sets it up), the same through the sign's Stop ("Stop Kokoro", koe.spec.js:229).
- In each language, the three new strings (plan-ahead.spec.js's words loop).
- The keep-awake (U272), in the test of an Itinerary opened while she works: a stand-in for the browser's wake lock (`navigator.wakeLock`,
  made before the page loads) is held while she works on the tap's line with GPS off, and let go when her turn ends.
- conversation-lines.spec.js: the setting's new words in Settings → Voice, checked by default.
- Prepare this day's gaps (U312): on a prepared day, "Nothing to say here yet" and "No other places" under each meal or stop lacking them
  (rows over too), a booked meal marked for its piece alone (a dinner with no kind and no end of its own, a meal only by its restaurant
  booking's kind, as the Plan's rows read it), a two-day stop and one ending after midnight marked on their start rows as the
  items stored; none under where the day starts or a spot (each row found first), none on a day nobody prepared, and none on the "Ends ·"
  rows of a prepared day (Sunday, once the dune lunch has its piece and the festival and the stargazing lack theirs again: the two end rows bare,
  beside one mark and one line, for the lunch alone). The button's line on a
  part-prepared day says what is missing, then "Keep annai on screen until Shiori is done."; plain on a prepared day with nothing missing ahead
  and on one nobody prepared. Its tap sends the same sentence after the traveller's line; her piece patch on the stargazing during that turn
  returns "It still has no other places: …", and the Itinerary and the button's line then show it lacking only those. Both kinds in one
  sentence and each alone (her own spot's tap in the Stop test, then records changed by hand), in English and, in the words loop, in
  Japanese, Chinese (Simplified) and Chinese (Traditional), with the button's plain line once nothing is missing. A day whose only prepared
  content is other places (Sunday's dune lunch, its piece taken off and an other place given) is marked and named for its piece, with no stop
  numbered; the same day with them taken away again, marks nothing and has the plain line.

Run with them, unchanged: plan.spec.js, plan-alternatives.spec.js, plan-moments.spec.js, koe.spec.js, voice-talk.spec.js, l10n.spec.js;
and, for the shell's draws nobody asks for and the dock's press, shell-render.spec.js (a shell started with no workspace), drive.spec.js,
now.spec.js, live.spec.js, moving.spec.js, take-up.spec.js, trips.spec.js, extensions.spec.js, ui-extension.spec.js, home-shell.spec.js,
dock-text.spec.js and form-keep.spec.js.

## Real things (RULES #12)

Before merge, through the agent with the real skills, as parts 1 to 3's checks were run: annai's memory store with the core-schemas, files,
places and web plugins, the skills from the branch, the branch's core text, `callRole` with Google keeping the conversation, the line sent
by the button's own call (`send(line, { chose: true })`; the screen is the e2e's). Free Gemini key lines 1 to 11 (never 12), read inside the
process and never printed; the named model gemini-3-flash-preview (parts 1 to 3's), and where its free day runs out, gemini-3.5-flash-lite
as a labelled substitute, never added to the named numbers; the user's local model, which they allowed for tests (2026-11-19), for one cell.
Public places the models can look up, as the earlier checks used; the report, with their names, stays on the build machine. Google's calls
spaced as part 1's second check spaced them (12.5 s a key), so the per-minute limit doesn't cut a counted run; a run cut by it (a free key's
per-minute limit: a provider limit of the whole app, not part 4's) is counted apart. A long day can pass one free key's 20 requests a day for
a model: give the run's role the same model twice, on two key lines (annai's own fallback moves on when one rests), and count the 429s. Kept
Google turns deleted at the end of each run.

| Cell | Runs | It must show |
|---|---|---|
| A. A long day, one Shiori | 3 English, 3 Japanese, named model; 1 English on the local model | a made-up schedule over public places: 8 items (a start, 2 meals, 3 stops with time, a booked dinner, a stay), 4 drives of 30 to 80 km; counted: **model calls** (the largest run, §3.3), look-ups, wall time, input, cached and output tokens, annai's own cost figure; spots, pieces and other places written as parts 1 and 3's checks count them; **§3.4's pass bar** (prepare-a-day loaded on the button's line; the day whole after one tap); where the turn ended against its 10th forced call and her first line to the traveller; her closing line reached the traveller |
| B. Stop and go on | 2 English, 1 Japanese | the harness stops the turn (the dock's Stop: `interrupt()`) after about a third of A's median calls, then sends the line again: no spot written twice, no piece written before the stop rewritten (count each), the rest done, the second turn's calls |
| C. The day changed | 2 English | after A's day, lunch moved an hour (the traveller's Change it: a patch by the harness), the line again: the pieces that name lunch's time patched (count), nothing else rewritten (count), no new look-up of what is done |
| D. Two halves | 2 English, 1 Japanese, Koe · Chat and Kokoro on the named model; 1 English more, stopped by the sign | Koe passes the line on and says nothing of the day of its own; Kokoro's line on what she is doing reaches the traveller; Kokoro's turn runs with no step-limit card; **§3.4's pass bar**; where Kokoro's turn ended against its 10th forced call and its first `tell_koe`; its calls and cost beside A's; the run more: the sign's Stop (`stopKokoro()`) after about a third of A's median calls, then the line again, counted as B |

About 16 runs; at 15 to 30 calls a run (my estimate for a long day: the measured days of 3 to 6 items took 5 to 22) about 250 to 500
requests: two free days, or the substitute where the named model's day runs out. Each cell's numbers go in the report with the model that
made them, with the count of days whole after one tap per cell. Part-done days often are the main session's design question (§3.3).

**The user's phone, after release** (their check list): in the installed app, with GPS off and the setting on, tap Prepare this day and
leave the phone (30 s auto-lock): the screen stays on until she is done, then goes off by itself (the Spec's device check "wake lock in the
installed app", §18, with GPS off: the keep-awake, U272); then the same with the side button pressed after the tap, unlocked after two
minutes: does the job go on, show the card, or restart. It is what Known limitation 1's "revisit when" is read against.

---

# Open questions for the main session

Each ready for chief or the user, with the recommended answer first.

1. **Prepare the day: its progress and its budget, which the agreed shape names.** The draft's item 4, which the user answered (Q-BD,
   2026-11-30): "It can stop and go on, as the pack does. *New: the button and its progress. A turn nobody watches stops after 50 model
   calls today (checked), so a long day needs that sized from a real run.*"; part 1's spec (:81-85): "part 4 adds a button, its progress
   and its budget, not a second way to write pieces." This spec builds neither of its own. The evidence: the button sends the traveller's
   own line, so the job is a watched turn with no step limit of annai's, with one Shiori or two halves (§3.1: budgets.js:121-128;
   loop.js:267, 297; halves.js:341, 1481; pinned by agent-budgets.test.js:350, 486); the 50 meets it only in a restart (another
   conversation opened mid-job, a reload or an update, iOS ending the page), and measured whole days took 5 to 22 model calls (§3.2), so a
   resumed day stays under 50 on every day measured. Its progress while it runs is the sign ("Thinking…" beside its Stop; with two halves the sign says the same), Kokoro's line through Koe, her closing words, and the Itinerary's rows (numbers, piece lines, "N other
   places"); its Stop is the dock's. A progress of its own needs to know that a job runs and for which day: a state in memory or stored,
   with every case of §2.3 to keep right; the pack has a done/total, a model's day has none to show. What is not known yet: how often a long
   day ends part-done (forcing ends early, §3.1; part 3's first check stopped after the first stop on 2 of 6 days); the real check counts
   the days whole after one tap (§3.4). *Recommended:* (a) as specified: the dock and Kokoro's sign are its progress and its Stop, the button
   again goes on, no budget of its own and 50 unchanged; the real check's long day is read against them, and its count of days whole after
   one tap comes back to you. Other answers: (b) as (a), and if the real check's days end part-done, a count under the button worked out
   from the plan with no state ("Shiori's words on 5 of 8 stops; other places on 2"); (c) a job state with "Preparing… · Stop" on the
   Itinerary, and a step limit of the job's own set from the real check's largest day with a margin. What waits on it: the build (§4.1, §10).
   **Answered:** the user, U271 (2026-12-06, through chief; docs/progress.md, Q-CB): option (a), "as specified, but why do we need the 50
   model calls limit? if we need it, make it configurable. but doubt the necessity of its existence"; their question on the 50 is the user's
   U282 (Q-CH), and the count of days whole after one tap goes back to them with the named model's rerun. **U282 answered** (the user,
   2026-12-06, through chief): "Take it out (Recommended)", its text as relayed: "no limit of annai's on any turn; "Steps per wake" and
   "Spend per day" stay for whoever wants a stop; revisit if a trace shows an unwatched turn running long". Its own build
   (unwatched-out-next) took the 50 out.

2. **Prepare the day while the phone would lock (Known limitation 1).** Point 4 (2026-11-29): "… and can work async ( in the background ) to
   the user as well."; limit (a), accepted 2026-11-30: "pieces, GPS and her voice only with annai in front, passed pieces waiting in the
   list". The job runs only while annai is on screen: locked (auto-lock included) or behind another app, it pauses, and goes on when annai is
   back **(my reading, until the phone check)**, or with Try again or the button; nothing written is lost. With GPS on and "Keep the screen on
   while GPS is on" (on by default: voice.js:61; wake-lock.js:15, 55 here, :10, 50 on main), the screen already doesn't lock by itself **(my reading: the
   wake lock can be refused, wake-lock.js:37-38 on main)**; with GPS off, the evening before at the inn, it does. *Recommended:* (a) Known
   limitation 1 as drafted, with the line under the button ("Keep annai on screen until she's done."), until the user's phone check shows how
   often a lock loses the job. Other answer: (b) hold the screen on while a turn the traveller started runs, in the existing keep-awake
   (`want()`, wake-lock.js:25 on main, :30 on this branch), its setting's words ("Keep the screen on while GPS is on", voice.js:61) changed in
   four languages, subject to a device check that the wake lock works in the installed app (Spec, "Device checklist": "wake lock in the
   installed app"); it covers auto-lock only, so Known limitation 1 stays for the side button and another app. What waits on it: Known
   limitation 1's text and the README line. **Answered:** the user, U272 (2026-12-06, through chief): "Hold the screen on (Recommended)",
   option (b), its text as relayed by chief: "while a turn you started runs, in the existing keep-awake; its setting's words change in four
   languages; needs a check on your phone that the wake lock works in the installed app; covers auto-lock only: the side button and another
   app still pause it". Built in plan-ahead-4-next (§4.3, §4.4) for her turns, housekeeping, waits and wakes, whatever started them, wider
   than the pick's words: as built, the user's U281 (2026-12-06) (the first review found work of the
   traveller's that a rule of "theirs" missed; this needs no second notion of theirs, and a reminder repeating every few minutes may then keep
   the screen on while annai is on screen). Known limitation 1 narrowed to the side button and another app; the device check is the user's
   phone check (§Tests).

# Calls to confirm

Each place this spec went beyond the user's words, the draft or parts 1 to 3:

1. **The tap is the traveller's line, not a wake of annai's own** (§2.1): it made the job watched, so the draft's "50 model calls" met
   it only in a restart (Open question 1); since the user's U282 (2026-12-06) no turn has a step limit of annai's.
2. **The tap lands in the conversation,** not on the Itinerary as Driving's quick asks stay (§2.1).
3. **No job state, no progress and no Stop of its own** (§2.3; Open question 1): "as the pack does" is met by today's Stops (the sign's Stop,
  one Shiori or two halves) and the button again, not by a Stop and "Download the rest" of its
   own.
4. **The button again: she goes on from what is written** (§7; the named model's rerun measures it); "all over" is asked in words.
5. **Today only what is still ahead** (§7), and **no button on a past day** (§4.1).
6. **One line under the button** says what it does and to keep annai on screen (§4.4): the one new sentence about the lock.
7. **No Wi-Fi wait** for the job (§5).
8. **The pack:** part 1's spec told the user "the offline pack downloads round the new stops by itself" (the draft: "the pack downloads
   round the new stops by itself"). What is true, as built and unchanged: only for a trip that already has a pack, on Wi-Fi, with annai and
   that trip open, a minute after the plan goes quiet; spots and other places are not in the pack (`planStops`, pack/plan.js:95-117); the
   button doesn't start a first download, and a trip with no pack keeps the Itinerary's "No offline pack yet." line (§5).
9. **No cost shown or confirmed before the tap** (§6).
10. **Which trip:** the Itinerary's own; when it isn't the open conversation (for example after its open failed), the tap opens it first as
    Ask Shiori about this does and sends nothing if the open fails, and the line carries the trip as its scope, so it never lands in another
    trip (one opened while the tap's open runs leaves it waiting in the Itinerary's trip, and the traveller where that open took them);
    Driving's `askIn` is not used and not changed (§2.1).
11. **The line's wording** ("Please prepare {day} for us.") and **its date as the tab shows it**, in the screens' language: an English line
    on Japanese screens carries "4月2日(金)" (§2.1, §4.4).
12. **The real check's long day** (8 items, 4 drives) is my choice of "long" (its 40-call margin for a restart's 50 went with the 50,
    U282: §3.3); so are its run count (about 16), the local model's one cell, and the pass bar's reading of "whole" (§3.4).
13. **A resumed job kept the restart's 50 and its card's words** ("something she was doing on her own, with no one asking"), after a switch,
    a reload, an update or iOS ending the page. Settled by the user's U282 (2026-12-06): the 50 and those words are gone, so a resumed job,
    and the job's line answering her wait in a turn annai began (Call 15), have no step limit of annai's (§3.3).
14. **Forcing is left as built** (`FORCED_STEPS`, §3.1): a long day that ends part-done keeps what she wrote and goes on with the button; the
    real check counts it, and part-done days often go to the main session as a design question (§3.3: found often, answered with the
    skill's lines, no design change).
15. **A tap while she waits on an answer becomes her answer** ("The user chose: …"), with no rule of its own (§4.1). In a turn annai began
    (a reminder, a restart, her add-on) the job kept that turn's 50 until the user's U282 (2026-12-06), which took it out (Call 13). No
    code change of part 4's.
16. **The screen held on for her turns, housekeeping, waits and wakes, whatever started them** (§4.3; a recap written from its own screen
    too since watch-mem-next, 2026-12-07: before, with GPS off auto-lock could stop that write, ending "The recap wasn't written"),
    wider than U272's "while a turn you started runs": as built, the user's U281 (2026-12-06). A reminder
    repeating every few minutes may so keep the screen on while annai is on screen, where auto-lock is longer than the gap between her turns
    **(not yet checked on a phone)**; the setting off stops it.
17. **Prepare this day's gaps** (the user's U312, 2026-12-08; gaps-next, its build and fix rounds 1 to 3), the readings and calls in it:
    - **Which items are asked** (§4.1): a piece of a meal (its kind as every reader reads it, `kindOf(item, booking)`: "meal" or "restaurant") or a stop with an
      end, at a time, with a point, booked or fixed or not, as the skill's step 4 asks; other places only of one neither fixed nor booked, as
      step 5 asks. A car is not asked (the skill's "Other places" bullet names a car among the items that get none, so its mark would never
      clear: fix round 1 reversed the build's reading, round 2 put the car into the skill's bullet). A meal written with another kind word
      ("lunch") isn't a meal: plan-a-trip and prepare-a-day say a meal's kind is "meal" and plan-a-trip a rental car's "car" ("meal" is the
      skills' word, "restaurant" the app's own, reached through a restaurant booking), and no word list is kept in the code; a word of her
      own for a car or a stop on an item that links no booking ("rental car", "taxi", none) is asked as a stop, which the first Deferred kind
      entry says. The kind of an item that links a booking is as every reader reads it (fix round 3, the design check of the re-review's
      step back: round 2's own reading of the item's word alone, and the skill clause "a booked item's is its booking's" written to cover it,
      gave a meal on a stay's booking two answers and made a flight written "transport" on its booking asked, its mark never to clear); the
      second Deferred kind entry says what that leaves. A meal or stop with no start time, or with no point (no place, or a name only),
      is not asked: the skill says to write no piece on an item with no start, which sits under "No time yet", with no button, and `prepares`
      asks a point of every item it names, though a place-less item's piece would be said at its start (pieceMoment). Put to chief by the
      main session as a known limitation (round 2); nothing is written in docs/limitations.md meanwhile. Stays stay out (the design's scope).
    - **One answer for every reader**: the screen asks `lacks` of the item as stored and of the row's booking (null for none, and for an item
      that is another thing than its booking), and her write's result asks it of the item as stored with none (it names no item that links a
      booking), not of the row's view (a stop that ends after midnight, or on another day, is drawn without its end on its start row: fix round 1).
    - **The button's line before the tap** (§4.1, §2.1): on a part-prepared day the same "Still missing: …" sentence, in the screens' language,
      then "Keep annai on screen until Shiori is done." (the main session's reading of "on the button of a part-prepared day"; the build had put
      it only in the line the tap sends). Where the traveller doesn't speak the screens' language the tap sends it in English, as the line.
    - **Her result's sentence also on `edit`** (a whole write of its text, sharing the guard); never on `piece: null`, an empty list, a
      booking, an item that links a booking (its kind may be its booking's, which the synchronous guard can't read; the skill gives such an item a
      piece only; fix round 3), or `swap_place` (the Itinerary and the button's line still show what it lacks); the sentence never says both.
    - **The marks show on rows already over** on today's tab and on every prepared day after the trip; only the button's line is limited to
      rows still ahead (the review: not an issue).
    - **The combined line may name an item twice** ("what Shiori says at Lunch at Cliffside Diner; other places for Lunch at Cliffside
      Diner"): kept, grouped by kind.
    - **A plugin's own Itinerary row** (plan-row) draws no marks; the button's line still names that row (the row is the plugin's, and the line
      is right: round 2's ruling, not an issue).
    - **Two existing results change:** a place-change patch giving "alternatives+" now ends with the no-piece sentence; a later piece patch
      outside a prepare draws the sentence too (the design check's Call 6), both tested.
    - **Three known limitations** (docs/limitations.md, approved with U312; limitation 2's sentence on a stop with nothing worth saying by
      chief's decision C608, 2026-12-08).
    - **What the real check measures for it** moves to cells (§3.4): whether her result's sentence pulls a piece onto a day nobody prepared,
      and two writes to one item in one reply (the review's B2 and B3).
    - **Words:** drafts in three languages for a native re-read (§4.1's table); "what Shiori says at" and a semicolon between the two kinds in
      English (round 2: "she" read as a third person in the line the tap sends); ここでの in the Japanese mark; 还没有 / 還沒有 in the Chinese
      zero lines; the second sentence of the button's line gains 準備が / 准备 / 準備 in Japanese and Chinese; its English names Shiori
      ("until Shiori is done": fix round 3, after "Still missing: other places for X." a "she" has no one it stands for).
    - **Round 2** (the re-review of 2026-12-08): an end row is never marked or named on a prepared day (an e2e check on Sunday); plan-a-trip's
      kind line names a rental car's "car", and prepare-a-day's "Other places" bullet and step 5 say what is asked; the Deferred kind entries
      each say Prepare this day also asks such an item. Its "All-day" in another case (a case-blind word in `prepares` alone) and its skill
      clause "a booked item's is its booking's" went in round 3.
    - **Round 3** (the design check of the re-review, RULES' step back): `lacks` and `prepares` read the kind as every reader reads it
      (`kindOf(item, booking)`: the Itinerary passes the row's booking, her write's result names no item that links one), `prepares` reads the
      exact word "all-day" as the Plan's rows do (no reader of its own for the word: an item spelled otherwise is timed everywhere and asked as
      one, which the first Deferred kind entry notes), and the skill clause went; the Deferred entries say what is left (a no-kind dinner or stop
      on a stay's, flight's, train's, ride's or car's booking is taken as that booking's: no mark, no name; a "car rental" or "taxi" with an end
      on no booking is asked as a stop).
    - **Round 4** (the final review of 2026-12-08; two small code changes, tests, words): one gate for a prepared day in the gaps, `gapsShown`
      (core plan.js: a piece or other places on any plan item), read by the Itinerary's marks and the button's line, so a day whose only prepared
      content is other places no longer shows no marks and a plain line while her write's result names the missing piece; `stopNumbers` is
      unchanged (a piece numbers), and an end row doesn't count (a stop ending on a later day doesn't make that day prepared). A whole write
      gives only what differs from the item stored (`gapNotes`, the guard's `before`), so a write that only moves a lunch's time, or an edit of
      its notes, no longer ends with "It still has no other places"; a patch is as it was. The words: "until Shiori is done." in §4.1; the
      kind of asked stop in `prepares`, §4.1 and the lessons (lessons-full's `"meal" or "restaurant", or a stop with an end; each at a time, with a
      point`; step 4 also asks a piece for each spot, while the pick and the design leave spots out); prepare-a-day's "## After" says the sentence
      is for "an item with no booking"; C606's entry and the README say "where nothing is missing"; README's Itinerary line, on the button, says
      "and another tap sends that line, which names what is missing"; the first Deferred kind entry says what an "All-Day" item, `spot`
      and the stay written "inn" come to; the Japanese lines put the topic first. Not changed (rulings of the brief): spots stay unasked; the
      button's line replaces the explanation on a part-prepared day; the marks stay amber; a booking with no plan item is Q-DF's.
    - **Round 5** (the re-read of round 4 by five slices, 2026-12-08; one small code change, tests, words): `gapNotes` compares other places by
      value (`eq`), so a whole write that restates the same ones with their keys in another order gives nothing; a whole write that only drops other
      places (or the piece) draws no sentence (Not an issue, §7: a note follows what she gives, and the Itinerary and the button still name the gap; one that
      also gives the other kind names the one it dropped);
      the tests pin the end row's exclusion (a meal 22:00 to 01:00 with a piece: the next day isn't prepared) and the stay's quiet line; README's
      Itinerary line numbers "the stops of a day with a piece", the gaps' "prepared" being a piece or other places (`gapsShown`), and its
      "nothing is missing" reads "nothing still ahead is missing", the "reads nothing" run being on a substitute model, with whether a line in
      words gets her to patch not measured yet; the Japanese line for other places takes まだ as the others do and the Chinese lines a space after
      each title.

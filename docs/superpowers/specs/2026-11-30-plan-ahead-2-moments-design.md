# Plan ahead, part 2: the moments

A builder's guide to plan ahead's part 2: Shiori speaks first at the moments of a plan day, with a prepared piece where there is one,
otherwise, with a connection, in her own words. Places and items in the examples are made up.

A file:line reference is a fact read in the code for this spec on 2026-11-30 at the tree of 802f71071 ("checked"); **(my reading)** marks
an inference; "per the audit" is a number from the wakes audit of 2026-11-16 (counts from the user's trace, machine-only notes), not read
again. "Part 1" is docs/superpowers/specs/2026-11-30-plan-ahead-design.md, built and released (e0cb4cbae); "Spec" is
docs/superpowers/specs/2026-10-15-annai-design.md. Written 2026-11-30 (21:40 PST) by an Opus xhigh agent from the main session's brief;
its spec check (RULES, "Spec check") comes next. What it decided beyond the user's words, the draft and part 1 is in "Calls to confirm".

## The goal, in the user's words (2026-11-29, from the trip; obvious spellings corrected)

6. "with the plan mode/feature in mind, shiori should be more proactive. in the actual trip, I basically need to ask shiori for
   everything, just like interacting with a chatbot... which is nothing special... less of a guide but more like an assistant. example:
   have to ask where to eat, after she recommend places, have to ask for card, after drive to the place, have to ask for menu
   recommendations. after eating, have to say we are done and what's the next plan. while on the day, also have to ask what's along the
   way. when there is some time to burn, have to ask what should we do... I assume shiori shall be able to help in a more active way.
   including explaining history / culture to us, recommend places to eat / things to do / recommend what to do next etc. combined with
   the plan ahead mode, maybe we will have more stuff for shiori to work with."
1. "plan for a drive / route / trip before hand, pre generate and download what shiori will say on what waypoint where (also maybe at
   what time) before we are out in the wild with maybe spotty internet. (deterministic or planned mode maybe we wanna call this)"
4. "... I assume shiori on the drive on the day just for adaptability, make sure everything is still on track, and can work async ( in
   the background ) to the user as well."

On wakes, 2026-11-16: "also, maybe let's not auto wake on app resume? when will we auto wake shiori? currently it looks like everytime
auto wake shiori just choose to sleep again?" Standing, 2026-11-12: "what I prefer is simple and robust solutions. Again that is #1 in our
agent rules. DO NOT miss that. Clever design sometimes also means accept known limitations early in design phase to avoid scope creeps
and bring in more vectors". 2026-10-19: "we are an agent on the go possibly with spotty internet." 2026-11-30, on points 2 and 3: "yeah
measure after the plan ahead is done. and I expect the context for llm also probably need some change now that plan ahead is one of the
core features."

## What is agreed

The user's design answers of 2026-11-30 (docs/progress.md, Q-BD): "Pieces on plan items (Recommended)", no mode; the four limits (a) to
(d), (a) being "pieces, GPS and her voice only with annai in front, passed pieces waiting in the list"; "Text, then clips"; "One tap
away"; a piece due with Live open: "annai, as written"; "Pieces first (Recommended)": part 1, then part 2. The row "A more proactive
Shiori" says parts 1 and 2 are that mechanism. Part 1's head paragraph for part 2 is the agreed shape: two plan events annai has none for
today, "an item ended" and "free time before the next one"; skill text for the user's examples (at the restaurant: its card, what to order;
the meal over: what is next, when to leave; setting off: what is along the way; time to burn); at each moment she speaks first, with a
prepared piece if there is one, otherwise, with a connection, in her own words. Nothing part 1 stores changes meaning.

## In short

- **One new plan event, `ended`: an item's planned end, while the traveller is still there.** It fires at the item's end time for a timed
  item with an end and no piece (not a spot, a flight, train or ride, or an all-day item), with GPS on only on a fix of now inside its place;
  with GPS off, or for an item with no place, by the clock and only on time. Found on coming back on screen while they are still there,
  it comes late, in the catch-up.
- **Free time is in its words, not a second event.** The wake says what is next, how far, and the minutes until they must leave for it;
  `FREE_MIN`, 30 minutes or more, is "free time". On arriving early the existing arrival wake does the same through the skill.
- **Setting off is the driving companion's activity watch,** which exists; its skill gets one line so it says where the drive goes.
- **No new stored field.** A stop's piece, said on arriving, already says what comes next and when to leave (part 1's skill), and gains
  what to do with a planned gap after it; so an item with a piece has no end moment.
- **With a connection, the end wakes her as any plan cue does** (both halves; Live takes it into its session); offline, annai says its own
  line from the plan's data, and holds nothing for later. Only with annai in front, as pieces.
- **A new skill, `on-the-day`,** named by the wake, says what to say at each moment; one line in her core instructions makes a suggested
  place come as a card with its directions, unasked.

---

## 1. What the traveller sees

No pieces today. They arrive at Cliffside Diner at 12:05 with annai on the dashboard: annai wakes Shiori for the arrival, as today, and
she says what the place is known for and what to order, from its menu she looks up. They put the phone away and eat. At 13:04 they are back
in the car in Cliffside's car park and annai is in front again: lunch was planned to 13:00, so the catch-up wakes her, and she says the
next stop, Gull Point at 14:00, about 24 minutes away, and that they have about half an hour to spare (32 minutes before they need to
leave); the harbour lookout, a few minutes off the road, and its card with Directions. As they pull out, her drive watch fires (the one the driving companion skill has her set), and
she says one thing on the way. Nobody asked.

A prepared day: on arriving at Cliffside annai says its piece, which already says to try the chowder, that Gull Point comes next and to
leave by 13:35, and what to do with the half hour before that. At 13:00, still at the table with annai on screen, nothing more is said: the
piece said it. As they pull out, her drive watch says where the drive goes, and the spots on the way say their pieces. Offline, at the end
of an unprepared lunch, annai shows and says its own line: "Lunch at Cliffside Diner: its planned time is over. Next on the itinerary:
Gull Point at 14:00. About 36 min before you need to leave for it."

## 2. When a moment comes

### 2.1 One moment: an item's end

`planWatches` (src/core/live/plan-watches.js:89-225, checked) gains one watch, `plan:<item>:ended`, for each timed item that has an end
(`base.end`, its end when after its start: :128-132, checked) and that is neither a spot (§3 of part 1: the loop's `continue` at :147-154,
checked), nor a flight, train or ride (`carrier`, :126, checked), nor all day (filtered out with untimed items at :92-96, checked), and
that carries no piece (§3.1).

| The item | Its end moment |
|---|---|
| a stop (with a place), GPS on | from its end until `WINDOW_MIN` after it, on a look with a fix of now inside its place (arrived's own inside test: accuracy within max(radius, 200 m), within the radius, 300 m, an airport 2 km) |
| a stop, GPS off (live mode off) | at its end, by the clock, if found within `LATE_MS` (2 min) of it |
| no place | the same |
| a piece on it (part 1) | none: its piece covered the end (§3.1) |
| no end, a spot, a flight, train or ride, all day, untimed | none |

- **Its window, with GPS on and a place,** is the plan's own window for a place, `WINDOW_MIN` (180 min, :49, checked), after its end, and
  being still there decides within it: they can't be still at lunch and at the next stop too, so no bound on the next item is needed. A
  next item that starts at this one's end (lunch to 13:00, the next at 13:00) still gets its moment, and one that has begun is "behind".
- **"Still there" is a condition, not a crossing.** A fix of now outside the place makes no moment (they have moved on: the driving
  companion's setting off and the next item's reminders take it); a fix of now inside, at any look in the window, does, also in a catch-up
  on coming back, late. A catch-up's first look, which sees where they were (`now(m)` is null on it: :327, checked), never fires it.
- **By the clock** (GPS off, or no place), nothing tells whether it is still the moment, so it is one only on time: found `LATE_MS` (2 min,
  the catch-up's own "late by", live.js:72, checked) or more after its end, it isn't made, as part 1 doesn't say a time piece that late
  (part 1, §6.1). A clock moment needs annai in front at the item's end. One number, read by both modules (`LATE_MS` moves to
  plan-watches.js, which live.js already imports, :4, checked).
- **Once.** A fired `ended` is spent, as `arrived` is (`forAt` binds only leave, late and coming-up to a time: live.js:1919-1922, checked);
  moving the item's end after it fired doesn't bring it back.
- **Why its planned end and not leaving its place.** The user's example is "the meal over (what is next, when to leave)": "when to leave"
  is said while they are still there. Leaving is setting off, which the driving companion's activity watch already marks (its skill sets it
  when GPS goes on: skills/driving-companion/SKILL.md, checked); a plan event on leaving would fire within a minute of it, a second wake for
  one moment. **(my reading)**
- **Why only with an end.** With no end annai can't tell when a visit is done; the screens' "half an hour after its start" (`over`,
  src/core/now.js:15-22, checked) is a rule for what is "next", and as a moment it would come minutes after a late arrival (a 14:00
  viewpoint reached at 14:25 would end at 14:30). A booking's own end (a stay's check-out with no plan item for it) has no plan watch at all,
  as today: `planWatches` reads plan items only (:89-96, checked). The plan-a-trip skill asks her to give a meal or a visit its end (§5.4).
- **Why not a flight, train or ride.** Its place is where it leaves from and its end is an arrival somewhere else (the loop's own comment,
  :203-211, checked); the items after it have their own reminders.

### 2.2 Free time: in the moment's words

The `ended` watch carries its next stop, worked out once in `planWatches`: the next timed item in the plan's order that isn't a spot, with
its title, its time, its time to be there (`by`: a flight's `AIRPORT_EARLY_MIN` before it, :158, checked), whether it is fixed, its place,
and its words for Shiori and for the traveller, made by the same `whatOf` its own watches use (:234-242, checked). At the moment:

- **Time to leave:** the next stop's `by` minus the rough trip to it from here (the fix of now), else from the item's place, by
  `travelMinutes` and the activity (`trip`, :342-345, checked), as the leave reminder counts (`leaving`, :370-378, checked). With no place on
  either side, no trip is counted.
- **Free time:** the minutes from now to that time to leave. `FREE_MIN` (30 min) or more is "free time", and the wake and annai's own line
  say it; less, they say when to leave.
- **Quiet when the next item's own reminder is about to speak:** a fixed next item that isn't a stay, with under `LEAVE_LEAD_MIN` (15 min,
  :26, checked) left before leaving for it, makes no moment. Its leave reminder, or its "In 15 min" when it has no place (`COMING_UP_MIN`,
  the same 15: :28, checked), says it; once they are late, running late does. A stay gets no leave reminder (:167, checked: its check-in is
  the earliest time to arrive), so the moment speaks for one.
- **A next item on another day** (or none): no free time is counted; the wake says the plan holds nothing more today, and what comes next.

Why one event and not two: "free time before the next one" happens at the end of something (the end of a meal, a visit) or on arriving
early. At an end it is a number in the end moment's words; on arriving the arrival wake exists, and the skill says what to do with time to
spare (§5.1). A separate event would have to decide when the traveller is "between" items with no item ending, which is the same question
asked twice (RULES #10). **(my reading; Open question 1)**

### 2.3 Beside today's events: never the same thing twice

| Event (checked: plan-watches.js) | Beside `ended` |
|---|---|
| `arrived` (:405-422) | earlier, in the item's own window (:335-340, which ends at its end); its words are about the place (what to look at, what to order); `ended`'s about what comes next |
| `leave`, `late` of the next fixed item (:383-397, :434-447) | `ended` is quiet with under 15 min to leave (above); before that the two say different things (time to spare against time to go) |
| `coming-up` of the next fixed item with no place (:398-404) | the same 15 min rule |
| `off-plan` (:448-455) | for a flexible item in its first hour, 3 km or more away: `ended` needs them at the item |
| `linger` (:456-474) | somewhere that isn't a plan place: the same |
| a spot's `near`, an item's `start` piece (part 1) | spots have no `ended`, and an item with a piece has none; the skill leaves the spots' stories to annai |
| the driving companion's activity watch (hers, not the plan's) | the skill splits the words: at the end, what is next and the time; setting off, what is on the way |
| a catch-up that also fires the next stop's arrival | `ended` is dropped, as the catch-up drops a leave line when the same item arrived (live.js:1176-1179, checked) |

Several firings of one look are one wake already (Spec §6.1: "Simultaneous triggers merge into one wake"; `#deliver` groups by
conversation, live.js:1718-1767, checked).

### 2.4 Only with annai in front; coming back

As part 1's pieces (limit (a)): an `ended` is made only with the page in view. Part 1's two checks read `w.prepared`
(`#look`, live.js:1637; `#endCatchUp`, :1171, checked); they read one helper instead, `onScreen(w)` in plan-watches.js: a piece's watch or
an `ended`. A plan file read again while hidden (`#reread` → `#check`, :1217-1224, checked) makes no moment, and a catch-up that ends with
the page away leaves it unmade, found again at the next look. No timer runs off screen (`#schedule` returns when hidden, :1866-1867,
checked); coming back, the catch-up finds it, late, and its wake says so ("late by N min: annai was off screen", `#reason`, :1776-1788,
checked). A moment never wakes her just because annai came back: only one whose item ended while they are still there; one by the clock
found late is not made.

## 3. What she says

### 3.1 A prepared item: no new field

- **No field for a moment's own words.** Part 1's skill already asks a stop's piece for "what to look at, what to order, how long to allow,
  what comes next and when to leave" (skills/prepare-a-day/SKILL.md, step 4, checked), and the arrival says it. A second piece on the item
  for its end would repeat that, and every reader part 1 built for one piece an item (the "Not heard" set by path, `heardPieces`,
  src/core/plan.js; the Itinerary's line, the details, Driving's strip, Koe's refusal, the transcript line) would take a second kind. "With a
  prepared piece if there is one" is the arrival piece, said before the end. **(Open question 3)**
- **An item with a piece has no end moment** (`pieceOf`, plan.js, checked: the same test the piece's own watch makes, plan-watches.js:143).
  The free time at its planned end is the plan's own gap, known when the piece was written, so a wake there would say what the piece said.
  Time nobody planned comes when they finish early and leave, which the driving companion's setting off covers (§5.5), or when they arrive
  early, where part 1 already says only the piece and wakes nobody (unchanged here). **(my reading)**
- **Planned gaps go in the piece.** The prepare-a-day skill gains a line: a stop followed by `FREE_MIN` or more before they must leave for
  the next says what to do with that time (§5.3).
- **A piece that wasn't heard** (annai away from before they arrived until after the item's planned end, when its arrival window has closed:
  plan-watches.js:337, checked) leaves that end silent too; the piece waits in the Itinerary, marked "Not heard" (part 1, §7.1).
- **Old files and backups:** nothing stored changes. A plan item gains no field; the plan's watches are worked out, never stored (:8-12,
  checked). The log gains a new `event` value, `ended`, in `trigger.fired` entries (live.js:1685-1690, checked) and in a `reminder` entry's
  `plan` data (annai's own line offline, §3.4). An older annai reading such an entry draws it with no words (`planWords`' default, :280,
  checked), which only a restore into an older install shows: annai updates itself. **(my reading)**

### 3.2 With a connection: her wake

**What wakes her:** the firing goes through `#deliver`'s online branch as every plan cue does (`arrived`, `off-plan`, `linger`): a
`trigger` wake with the firing's text as its reason, its fallback as a cue (`reminds` counts only time watches and the plan's leave, late
and coming-up as reminders: live.js:86, checked; so `ended` is a cue, owed only until a model answers), its item's title for the
conversation's line ("Shiori woke for a reminder, or something she watches for: Lunch at Cliffside Diner.", talk.js:126-130, checked).
Budgets apply as to any trigger: quiet hours and wakes per hour (loop.js:1401-1425, checked).

**Which half answers:** the trigger route, unchanged (halves.js:980-1013, checked). With two halves, Kokoro and Koe both: Koe says the
simple part at once ("A reminder or trigger: say simple things at once; for anything that needs judgement, wait for Kokoro's note",
src/core/koe/instructions.js:36, checked) from the wake's words and its `<today>` view; Kokoro is told what Koe says (`KOE_SAYING`,
halves.js:49, 1005, checked), loads the skill, looks things up (the next stop's hours today, what is near: `nearby` reads the offline pack
first) and passes on only what Koe didn't say. Koe · Chat answers in a chat turn; Koe · Realtime takes the wake into its open session, or
opens one for it as for any trigger (`LiveKoe.wake` → `#go`, src/core/koe/live.js:1060-1071, 1270-1294, checked). One Shiori (no Koe
model) answers it all herself. No new route: Koe alone can't look up hours or judge a suggestion (its tools: koe/tools.js:5, checked).

**What the wake tells her** (English, for Shiori, made in `CHECK.ended`; the reason line `#reason` ends with "."):

`Plan: the planned time of "Lunch at Cliffside Diner" (12:00–13:00) is over, and the user is still there; next on the plan: "Gull Point" (14:00), 14.2 km away in a straight line, about 24 min by car: about 36 min free before leaving for it. The on-the-day skill says what to say`

Its parts, each from data the watch holds: the item and its planned span (`span`, :313-318, checked); "and the user is still there", or
"(where the user is isn't known: GPS is off)", or nothing for an item with no place; the next stop with its constraint (`tag`, :323,
checked: "can't be moved" for a fixed one, nothing for a flexible one), its straight-line distance and rough minutes when there are places
on both sides; then "about N min free before leaving for it" at `FREE_MIN` or more, else "to leave by HH:MM" (or "it is time to leave");
"nothing more is on the plan today; next: … tomorrow at …" or "nothing more is on the plan". What is near isn't listed: looking it up is
hers (`nearby`), and the now block already names where she is (context.js:220-238, checked). Its `at` is the item's end, so a catch-up can
tell it is late (`#firedOf`, live.js:1645-1655, checked).

**`arrived`'s text names the skill too:** ". The on-the-day skill says what to say" after its words (:421), as off-plan and linger name
the replanning skill (:454, :469, checked). An arrival with a piece wakes nobody (part 1), so this reaches only unprepared stops.

### 3.3 How she doesn't wake only to sleep

The user's 2026-11-16 question is about wakes that end in sleep. The design keeps a moment from being one:

1. **Few moments, each with a purpose:** only items with an end, only while they are still there, only with annai in front, once each; none
   for spots, carriers, all-day items or items with a piece; none when the next item's own reminder is under 15 minutes away; none held for
   when the connection comes back (§3.4).
2. **The wake says what she is there for** (the end, the next stop, the time to leave or to spare) and names the skill, whose first rule is
   that each moment gets a word: what is next and when, at least (§5.1). Koe says that part at once; Kokoro sleeps only after Koe has said
   it, having checked what is next (the next stop open today, a closure): the user's "make sure everything is still on track".
3. **No moment on resume by itself:** the catch-up wakes her only when something fired while away (live.js:1180, checked; 0 catch-up
   wakes in 26 days, per the audit); an end comes in it only while they are still at the item.
4. **A personality that speaks only when asked** (assets/personalities/quiet.md, checked: "Speak up unasked only for reminders, booked times,
   and anything that affects safety or a fixed plan") still has something to say: the skill tells her to say only what is next and when to
   leave then, a fixed plan's words.

### 3.4 Offline, no piece

`#deliver`'s offline branch says the cues and reminders itself and holds the wake text for when the connection comes back
(live.js:1753-1757, checked). An `ended` firing:
- **is said by annai as its own line**, from its `say` data in the screens' language, through the reminder path: a card, and aloud with voice
  on (Koe's voice with a connection, otherwise the next voice in the list that speaks, the phone's own voice last; part 1, §6.3): "Lunch at
  Cliffside Diner: its planned time is over. Next on the itinerary: Gull Point at 14:00. About 36 min before you need to leave for it."
  (the last sentence only with free time; "Nothing more is on the itinerary." with no next stop);
- **is kept out of `#held`**: its moment is over when the connection comes back, and a wake for it then would be one to sleep through. If
  nothing else was held, nothing wakes her; her transcript has the `reminder` entry ("Shown and said aloud by annai itself, since you
  couldn't be reached: …", transcript.js:402-411, checked).

The same line is what annai shows if no model answers the wake ("A cue is shown too, as at the turn's end when no model answered",
`#showOwed`, loop.js:2436-2449, checked), and what quiet hours show at once while they hold her (loop.js:1404-1410, checked).

### 3.5 How many, and what they cost

Arithmetic from the audit's numbers, labelled as such: a moment is one Koe turn and one Kokoro turn, as any plan trigger.

- Koe's trigger turn: $0.002 (the one in the audit's week). Kokoro's trigger turns, the whole trace: 14 for $2.095, a mean of $0.150; the
  13 without the cold $1.416 one: $0.679, a mean of $0.052. Cold Kokoro first steps: 9 of 64 turns in the week (14%); the 6 cold wakes that
  weren't the user's: $2.303, a mean of $0.384.
- So a moment costs about **$0.054 warm**, about **$0.39 cold** at the mean, **$1.42** at the largest seen (arithmetic).
- **A typical prepared day** (my reading of one: 6 stops, 3 with an end, all with pieces, 8 spots): **no end moment**, so part 2 adds no
  wake to it. Arrivals with pieces wake nobody (part 1); her drive watch, which the driving companion skill has her set when GPS goes on,
  fires on each setting off as before, now with words (§5.5). A stop left without a piece makes one moment: about $0.054 warm, $0.39 cold at the mean.
- **The same day unprepared:** 3 end moments, about $0.16 warm, $1.17 cold at the mean, $4.26 at the worst seen, beside what its arrivals
  already cost today.
- **Cold is likelier at an end than the week's 14% (my reading, not measured):** an end follows a stay of about an hour, past a 5-minute
  cache and near a 1-hour one (`cacheTtl`, loop.js:100, checked). The audit's proposal to defer Kokoro's wakes while her cache is cold isn't
  built (docs/progress.md, the wakes row, checked); whether moments need it is for the measurement the user asked for (Open question 4).
- Live voice turns show no cost in the trace (per the audit).

## 4. Voice modes, Live, music, no voice

A moment with a connection is her turn, not annai's piece, so it does what any plan cue does today, in every mode. Where part 2
differs from part 1: part 1's pieces are said by annai and Live is only told (part 1, §6.2); a moment goes into Live as her own turn.

| Situation | A moment |
|---|---|
| Voice off | her lines as text; Koe's wake line in the conversation |
| Koe · Chat (the default since 2026-11-29), one Shiori or two halves | Koe's chat turn, said through the speech-out list; Kokoro's note after it |
| Koe · Realtime, a session open | the wake goes into the session; she says it in her live voice; Kokoro as above. No told turn (part 1's is for annai's words) |
| Koe · Realtime, no session | the wake opens one, as any trigger does (koe/live.js:1270-1294, checked), with the microphone only if sound is unlocked (:1281, checked) |
| Keep my music playing on | her voice as `ambient`: over the music, not lowered, silent in silent mode; no microphone opens by itself (Spec §10.1; part 1, §6.3) |
| Keep my music playing off | `playback`: it pauses their music (Spec §10.1) |
| Sound not unlocked (no tap in annai since it started) | as any line of hers: the card or bubble, unsaid (my reading of voice.js:108-114, as part 1 read it) |
| No voice that can speak | text |
| No connection | annai's own line (§3.4) |
| A piece of part 1 due during a moment | part 1's rules: with Live voiced it cuts her turn; with Koe · Chat it waits in the speaker's queue |

## 5. The skill text

Her instructions are English; her words come in the user's language (docs/lessons.md, 2026-11-14). The texts describe what to say and
quote nothing for her to repeat (LESSONS.md, "Never quote words for a model to say"). Each to be checked on a real model before merge (§
Tests, real).

### 5.1 New: skills/on-the-day/SKILL.md

```markdown
---
name: on-the-day
description: "When annai wakes you at a moment of the day's plan (arriving at a stop, an item's planned time over): what to say first, so the user doesn't have to ask."
---
# On the day

On the day you guide: at each moment of the plan you speak first, so the user doesn't have to ask what to eat, what is next or what to do with spare time. annai wakes you at these moments with what it knows: what ended or where they arrived, what is next, how far, and how long they have. Every moment gets a word from you, a sentence or two they can hear while driving: at least what is next and when. Your personality sets how much more; one that speaks only when asked says only what is next and when to leave. With two halves, Koe says the plain part at once: tell Koe only what it left out, and sleep once it has all been said.

## Arriving at a stop
- A meal: what the place is known for and what to order, from its menu or reviews you find now. Found nothing you trust: what kind of place it is, and no dishes.
- A sight or a visit: what to look at first, and how long to allow.
- Half an hour or more before a fixed item's time: how long they have, and one thing to do with it near here.
An item with a piece is annai's on arriving: it says the piece, and you aren't woken.

## An item's planned time is over
annai wakes you while they are still there (or, with GPS off, at its time).
- First check that what is next is still on: open today, not closed, unless it is booked. Say so only if it isn't.
- Little time: what is next, at what time, and when to leave.
- Free time (annai says how long): what is next and when to leave, and one thing worth doing with the time, near here or on the way.
- A meal time falls in it and no meal is planned: where to eat.
- Nothing more on the plan today: say so, and one idea for the rest of the day.
- The spots on the way speak for themselves: annai says their pieces. Don't tell those stories.
An item with a piece doesn't wake you here: its piece already said what comes next.
```

### 5.2 Her core instructions: the card (src/core/agent/instructions.js, `CORE`)

One line after "Keep messages short" (instructions.js:20, checked), restarting every provider's cache once at the release (the file's
warning, :1-4):

`- When you suggest somewhere to go (to eat, to see, to stop), show each as a card with its directions (maps_link) in the same turn, without being asked: at most three, each with why.`

Why here and not in the skill: the user asked for the card after a suggestion of hers in an ordinary exchange ("after she recommend
places, have to ask for card"), which loads no skill. With two halves, Kokoro's `show` reaches the traveller as a card through Koe or annai
(`#gate` and `#present`, halves.js:1469-1531, checked).

### 5.3 prepare-a-day (skills/prepare-a-day/SKILL.md)

- In the first paragraph, after "You are not woken for a piece; …": `Nor at the end of an item that has a piece: what its piece says of what comes next is all they hear then.`
- Step 4, after "what comes next and when to leave": `A stop followed by half an hour or more before they must leave for the next: say what to do with that time, near there.`

### 5.4 plan-a-trip (skills/plan-a-trip/SKILL.md)

One bullet after the `fixed` bullet: `- Give a meal or a visit its end when you know how long it takes: annai wakes you when its time is over while they are still there, to say what comes next.`

### 5.5 driving-companion (skills/driving-companion/SKILL.md)

Under "When driving starts", first: `- Say where the drive goes: the next stop and when they are due there, and one thing worth knowing on the way, or worth doing when they have half an hour or more to spare before it; if you have told them what is next since they stopped, only the thing on the way. The spots whose pieces annai says by itself are not yours to tell.`
"When one fires" keeps "If nothing is worth it, sleep without speaking" for the moved and every watches. (Part 1 left this skill as it was;
setting off is one of the user's examples, and the watch already wakes her then. Open question 6.)

### 5.6 Words the traveller sees, in four languages

The English source, then l10n/ja.tsv, zh-Hans.tsv, zh-Hant.tsv (drafts, to the style files ja-style.md and zh-style.md and the strings
check; "Next on the itinerary: {0} at {1}." and "Nothing more is on the itinerary." exist already, plan-watches.js:278-279):

| English | ja | zh-Hans | zh-Hant |
|---|---|---|---|
| {0}: its planned time is over. | {0}：予定の時間が過ぎました。 | {0}：预定的时间已结束。 | {0}：預定的時間已結束。 |
| About {0} min before you need to leave for it. | 出発まであと約{0}分あります。 | 距离出发还有约 {0} 分钟。 | 距離出發還有約 {0} 分鐘。 |
| Shiori's own skills: the driving companion, replanning, planning a trip, preparing a day ahead, and guiding the day. | Shiori自身のスキル：運転のお供、予定の組み直し、旅の計画、1日の事前準備、当日の案内。 | Shiori 自带的技能：驾驶陪伴、重新规划、规划旅行、提前准备一天的行程和当天的导览。 | Shiori 內建的技能：駕駛陪伴、重新規劃、規劃旅行、預先準備一天的行程和當天的導覽。 |

## 6. Numbers and their reasons

| Number | Value | Reason | Revisit |
|---|---|---|---|
| `FREE_MIN` | 30 min | the plan's own length of a stop, `LINGER_MIN` (20 min, plan-watches.js:63: stopped that long counts as a stop), plus about 5 min each way (the rough travel model: 2.5 km by car or 300 m on foot, geo.js:51, 61-66); under it nothing suggested fits before the next item's leave reminder asks them to go | one real drive |
| quiet before a fixed next item | under 15 min to leave | `LEAVE_LEAD_MIN` and `COMING_UP_MIN` (15, :26, :28): that item's own reminder comes then | — |
| the end's window, GPS on and a place | `WINDOW_MIN` (180 min) after the end, while still there | the plan's window for when a place on the plan counts (:49), as `arrived` reads it | the real drive |
| the end by the clock | found within `LATE_MS` (2 min) of it | the catch-up's own "late by" (live.js:72), part 1's rule for a time piece: a moment's words are wrong said late | the real drive |
| "still there" | arrived's inside test: within the radius (300 m, an airport 2 km), accuracy within max(radius, 200 m) | one check path for "at the item" (:335-340) | the real drive |
| the skills' "half an hour" (on-the-day, prepare-a-day, driving-companion) | `FREE_MIN` | a test pins them together, as part 1 pins "1 km" to `SPOT_M` | with `FREE_MIN` |

## 7. Not in part 2

A field for a moment's own words; a moment on leaving a place; a separate free-time event; moments for items with no end, spots,
carriers, or a booking with no plan item; moments with annai out of view or through the push relay (limit (a)); a new wake route; any
change to Kokoro's or Koe's context (the measurement the user asked for); the cold-cache deferral the audit proposed; alternatives (part
3), Prepare the day as one job (part 4), clips (part 5).

---

# Known-limitation drafts

For the main session to ask about, each its own question (RULES, "Known limitations need the user's OK"); none is approved. Each also gets a
line in the README's Itinerary section once approved.

### Shiori speaks at an item's end only when annai is in front while they are still there
- **Kind:** known limitation.
- **What the traveller sees:** with GPS on, Shiori brings up what comes next at an item's planned end only if annai is on screen while they
  are still at its place, then or when they come back to annai there. With the phone away until they have left (a fix outside the place),
  nothing is said for that end; their drive watch, if she set one, speaks as they set off, and the next item's reminders come as before.
  With GPS off, or for an item with no place, the end comes by the clock, and only if annai is in front then.
- **Why:** an iPhone web app gets no position and makes no sound off screen (limit (a)); words about an end said once they have moved on
  talk about a place behind them, and by the clock annai can't tell whether they are still there, so a clock moment counts only on time.
- **Revisit when:** a real drive shows ends missed often, or the user wants the moment on leaving.

### An item with no end time has no end moment
- **Kind:** known limitation.
- **What the traveller sees:** a check-in, a sight or anything planned with only a start gets no word from Shiori when it is done; a stay's
  check-out on a booking with no plan item for it neither.
- **Why:** annai can't tell when such a visit is done; the screens' "half an hour after its start" would make a moment minutes after a late
  arrival. The planning skills ask her to give meals and visits an end.
- **Revisit when:** a real drive shows her plans leaving ends off, or the user misses a moment at such an item.

### With no connection, an item's end gets annai's own line, and Shiori never hears of it as a moment
- **Kind:** known limitation.
- **What the traveller sees:** offline, at an item's end annai shows and says its own line (its planned time is over, what is next, the
  time to spare), with no suggestion of what to do; she isn't woken for it when the connection comes back.
- **Why:** she can't be reached; by the time she can, the moment is over, and a wake for it then is one she would sleep through.
- **Revisit when:** a drive with long offline stretches shows the line of no use, or part 5's clips make a prepared line for the end worth it.

### At the end of a stop with a piece nothing more is said
- **Kind:** known limitation.
- **What the traveller sees:** on a day Shiori prepared, at the end of a stop with a piece nothing is said: its piece said, on arriving,
  what comes next, when to leave and what to do with a planned gap. If they missed the piece (annai away from before they arrived until
  after the end), that stop's end is silent too, and the piece waits in the Itinerary, marked "Not heard". Leaving early, her drive watch
  says where the drive goes as they set off.
- **Why:** at the planned end the free time is the plan's own, known when the piece was written; a wake there would cost a model turn for
  words already said.
- **Revisit when:** the user wants the next stop said again at each end, or a real drive shows prepared ends missed.

### With quiet hours set, an item's end during them wakes Shiori when they end
- **Kind:** known limitation.
- **What the traveller sees:** with quiet hours on (they are off unless set), an item ending in them gets annai's own line at once, and
  Shiori is woken for it when quiet hours end, when it is stale: she may say what is first that day, or nothing.
- **Why:** quiet hours hold every wake that isn't the user's and wake it after (loop.js:1404-1410); dropping moments there is one more
  rule for a setting with no default.
- **Revisit when:** the user sets quiet hours and meets it.

---

# Every place the change must reach

**The plan's watches** (src/core/live/plan-watches.js)
- `FREE_MIN` (30), with its reason.
- `planWatches`: for a timed item with an end and no piece that isn't a spot or a carrier, `plan:<item>:ended` with `when` holding the
  base, its place and radius when it has one, `next` (the next timed item that isn't a spot: `item`, `title`, `at`, `by`, `tz`, `fixed`,
  whether it is a stay, `place`, its `what` and `short` by `whatOf`); a static fallback and `say` with no free time (the check's own
  replace them).
- `CHECK.ended`: with a place and GPS on, from the end until `WINDOW_MIN` after it, on a fix of now inside (arrived's inside test, split
  out of `inPlace` so both call it); otherwise from the end until `LATE_MS` after it; the trip to the next and the free time (`trip`,
  `far`); null for a fixed next that isn't a stay with under `LEAVE_LEAD_MIN`; returns `text`, `at: w.end`, `fallback` (annai's English:
  the item's time over, the next, the free minutes) and `say`.
- `LATE_MS` moves here from live.js (:72), which imports it.
- `NEXT.ended` (its end, until then), `DESCRIBE.ended`.
- `PlanSay` gains `free`; `planWords` a case `ended` (its title's time over, then the next as linger says it, through one helper both use,
  then the free minutes when set).
- `onScreen(w)`: a piece's watch or an `ended`.
- `CHECK.arrived`'s text ends ". The on-the-day skill says what to say".

**Live mode** (src/core/live/live.js)
- `#look` (:1637) and `#endCatchUp` (:1171) read `onScreen` in place of `w.prepared`.
- `#endCatchUp` (:1179) also drops an `ended` whose `next.item` arrived in the same catch-up.
- `#deliver`'s offline branch (:1753-1757) keeps `ended` firings out of `#held`, and holds nothing when they were all it had.

**Instructions and skills**
- src/core/agent/instructions.js: the card line (§5.2).
- skills/on-the-day/SKILL.md (new); skills/prepare-a-day, plan-a-trip, driving-companion (§5.3 to 5.5).
- src/plugins/skills/index.js: `BUILT_IN` gains `on-the-day`; the manifest's description (§5.6). Then `npm run stamp`, so shell.json lists
  the new file and the service worker keeps it offline (part 1's note).

**Words:** the three strings of §5.6 in l10n/ja.tsv, zh-Hans.tsv, zh-Hant.tsv (and what the repo's strings step builds from them).

**Not changed, checked:** Koe's tools and route, `Halves.wake`, the push relay (`reminders()` mirrors only time watches and the plan's
leave and coming-up: live.js:567-632), the recap (`visited` reads arrived and near only: src/core/after/journey.js:147), stamps
(src/core/after/stamps.js:17-19), both halves' context (context.js, koe/context.js), the Itinerary, an item's details, Driving, the Trace
(its line shows the watch id and text: src/ui/screens/trace.js:252).

**Docs**
- The main spec: §6.1 (a trigger includes an item's end), §11.3 (the plan's watches: `ended`, its window, free time, quiet before a
  fixed next item, on screen only), §11.4 (the catch-up: an end found while still there; dropped when the next stop arrived), §17 (offline:
  annai's own line, not held), §19's `skills/` line (:1423).
- README: a line on the moments; one line for each approved limitation.
- docs/limitations.md: the approved entries (the main session). docs/progress.md: the row (the main session).
- No lessons entry: an addition (a new plan event), not a change to an API whose design was wrong (the main session's call; Calls to
  confirm).

---

# Tests

## Unit (test/unit)

- **live-plan-watches.test.js:** an item with an end gets `ended` with its `next` (spots skipped); none for no end, a piece, a spot, a
  flight, train or ride, all day, untimed; it fires at its end by the clock with GPS off and with no place, not 2 min or more after it; with
  GPS on only on a fix of now inside (not outside, not on a catch-up's first look, not with a fix less accurate than the gate), up to
  3 h after the end; a next item that starts at the end; quiet with a fixed next under 15 min to leave, not with a flexible one or a stay; the free
  minutes from the fix, else from the item's place, else none, and said only from 30; a next on another day and none; `at` is the end;
  `planWords('ended')` in each shape; `onScreen`; arrived's text names the skill.
- **live engine** (test/unit/live-kit.js): online, an `ended` makes one trigger wake with its reason and a cue fallback; offline, a card in
  the screens' words and nothing held (reconnecting wakes nobody when it was alone); a hidden look doesn't make it; a catch-up the page
  leaves before its fix leaves it unmade, found again; a catch-up inside the place delivers it late; one that also fires the next stop's
  arrival drops it; spent once, also after its end moves.
- **halves:** an `ended` wake goes to both halves as a trigger, Kokoro told what Koe says, and into an open live session.
- **builtin-skills.test.js:** `BUILT_IN` has `on-the-day`; the name the wake text gives is a built-in skill; "half an hour" in on-the-day,
  prepare-a-day and driving-companion stands for `FREE_MIN`.
- **The bundled simulation** (assets/simulations/big-sur.json has four items with an end, checked): live-big-sur.test.js and any unit
  test that counts its firings or wakes now sees the ends that fall with the track inside the place: each count updated, with the reason.
- **strings and l10n tests:** the new words.

## End to end (test/e2e)

A new **plan-moments.spec.js**, with a made-up day (Cliffside Diner lunch 12:00–13:00; Gull Point flexible at 14:00, 14 km on), the trip
simulation driving it, and the stand-in model counting wakes:
- At 13:00 with the simulated position inside Cliffside: one wake whose reason names the end, the next stop and the free time; Koe's line in
  the conversation with "Shiori woke for a reminder…: Lunch at Cliffside Diner".
- Outside at 13:00: no wake. Locked through 13:00 and back on screen inside: one catch-up wake, late. Back on screen 2 km away: none.
- Offline at 13:00: the card with the new words, said; back online: no wake.
- A lunch with a piece: its piece on arriving, and nothing at 13:00, online or offline.
- GPS off: at 13:00 by the clock with annai on screen; locked through 13:00 and back at 13:10: nothing.
- Koe · Realtime (the realtime stand-in): the wake goes into the session.
- In each language: the new words.

Run with them, unchanged or updated with a reason: plan-ahead.spec.js, plan.spec.js, drive.spec.js, live.spec.js, live-koe.spec.js,
koe-modes.spec.js, voice-talk.spec.js, after-simulate.spec.js (the bundled simulation now has ends), l10n.spec.js, trace.spec.js.

## Real things (RULES #12)

**A moment answered by real models, before merge,** on the free Gemini keys part 1's real checks used (gemini-3-flash-preview as Koe ·
Chat's and Kokoro's model, gemini-3.8-live for Koe · Realtime), through the agent with the real skills, as plan-ahead-1-real2 and real3
ran (the build machine's notes). English and Japanese, 5 runs each, the shapes: an end with 36 min free; an end with 10 min to a flexible
next stop; the day's last item; arriving at an unprepared meal; the Quiet personality with 36 min free; Koe · Realtime with 36 min free;
and setting off (her drive watch firing after lunch, with a piece said there an hour before). It must show:
- in every run, a line reaching the traveller (Koe's, or Live's) that names what is next and when, within about the time Koe's first line
  takes (2.0 s at the median for a typed line, 2026-11-10's runs: halves.js:65-70);
- no moment that reaches the traveller with no word at all (no Koe turn that only sleeps);
- with free time, one suggestion near here, given as a card with a directions link, in at least 4 of 5 runs a language;
- at the meal, a dish or the kind of place from a look-up, and no opening hours or prices not found by a tool;
- setting off: where the drive goes and one thing on the way, nothing that repeats the piece's words or a spot's; the Quiet personality:
  what is next and when to leave, no suggestion;
- Japanese runs answer in Japanese;
- and, counted for the measurement the user asked for (not a gate): lines where Koe and Kokoro's note say the same thing, each run's model
  calls and cost.

**One real drive after release,** the user's: whether the end moments come when they are welcome, `FREE_MIN`, and how often an end is
missed with the phone away.

The command: `npm run check` (types, unit tests, size, stamp, catalog, strings), then the e2e specs above with Playwright.

---

# Open questions for the main session

1. **One event, not two.** Free time is a number in the end moment's words, and the arrival covers arriving early through the skill.
   *Recommended:* one event. Flag: the agreed paragraph names two plan events; nothing the traveller gets is dropped, but it is the main
   session's to judge whether that is a change to what the user picked.
2. **When "an item ended" fires:** at its planned end while they are still there (recommended), or on leaving its place. Leaving would
   double the driving companion's setting off and miss the "when to leave" of the user's example.
3. **No field for a moment's own words; an item with a piece has no end moment.** *Recommended:* as written. Flag: "with a prepared piece
   if there is one" is read as the arrival piece, said before the end (it says what comes next, when to leave and, with this part, what
   to do with a planned gap); the other readings are an `after` piece on the item (a second piece in every reader part 1 built) or waking
   her at every prepared end (a model turn for words already said).
4. **Who answers, and the cost.** *Recommended:* the existing trigger route, both halves; no Koe-only route and no cold-cache deferral now:
   both belong to the "Smaller requests" measurement the user asked for after plan ahead. The arithmetic (§3.5): a prepared day adds no
   wake; an unprepared one with 3 ends, about $0.16 warm to $4.26 at the worst cold seen.
5. **Offline:** annai's own line, not held for later (recommended), or nothing at all.
6. **The driving companion's setting-off line** (§5.5). Part 1's call left the skill as it was. *Recommended:* add it: "setting off" is one
   of the user's examples, and the watch already wakes her then.
7. **The card line in her core instructions** (§5.2), one cache restart at release. *Recommended:* yes; the skill alone would miss the
   ordinary exchange the user described.
8. **The Deferred entry "A piece said again once when its item gains or loses a place"** names part 2 for its revisit. Part 2 touches no
   piece's watch id. *Recommended:* keep it Deferred, its revisit moved to its own small change right after part 2 (RULES: a deferral is
   the next version's work); making it a known limitation needs the user's or chief's OK.

# Calls to confirm

Each place this spec went beyond the user's words, the draft, or part 1:

1. **One event, `ended`,** with free time in its words; "free time" is no event of its own (Open question 1).
2. **"An item ended" is its planned end, only while they are still there** (GPS on, a fix of now inside its place), by the clock with GPS
   off or no place; not on leaving (Open question 2).
3. **Only items with an end and no piece;** none for spots, flights, trains, rides, all-day or untimed items, or a booking with no plan item; a stay with
   an end of its own gets one at its check-out time.
4. **`FREE_MIN` = 30 min**, from `LINGER_MIN` plus about 5 minutes each way.
5. **Quiet before a fixed next item that isn't a stay** whose leave or "In 15 min" is under 15 minutes away.
6. **The window:** with GPS on and a place, 3 hours after the end while they are still there (a next item that starts at the end, or has
   begun, doesn't close it); by the clock, only within 2 minutes of the end (part 1's rule for a late time piece), with `LATE_MS` moved to
   plan-watches.js; spent once, also when its end moves later.
7. **No new stored field;** an item with a piece has no end moment (Open question 3); prepare-a-day's pieces say what to do with a
   planned gap; the new log value `ended` in `trigger.fired` and in a `reminder` entry's `plan`, with no lessons entry.
8. **Offline: annai's own line from the plan's data, and nothing held** for when the connection comes back (Open question 5).
9. **On screen only,** as part 1's pieces: one helper, `onScreen`, for both.
10. **A catch-up drops an end** when it also fires the next stop's arrival, as it drops a leave line.
11. **The wake names a new skill, `on-the-day`; arrived's wake text names it too** (a change to an existing event's English for Shiori).
12. **"have to ask for card" is read as the card for a place she suggests,** after the suggestion, in any exchange (the user's order:
    "after she recommend places, have to ask for card, after drive to the place"), so a line in her core instructions; part 1's paragraph
    puts "its card" at the restaurant.
13. **Kokoro's job at an end includes checking that what is next is still on** (open today, a closure), from the user's "make sure
    everything is still on track".
14. **The driving companion gets a setting-off line** (Open question 6); plan-a-trip asks her to give meals and visits an end;
    prepare-a-day gets its free-time line and the end rule.
15. **A personality that speaks only when asked** still gets a word at a moment: what is next and when to leave.
16. **The existing trigger route, both halves,** with no Koe-only route and no cold-cache deferral (Open question 4).
17. **The arithmetic's "typical prepared day"** (6 stops, 3 with an end, 8 spots) is my reading, not a measured day.

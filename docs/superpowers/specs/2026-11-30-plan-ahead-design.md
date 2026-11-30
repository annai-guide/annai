# Plan ahead

A builder's guide to plan ahead, part 1: a piece on a plan item, said as written. Parts 2 to 5 are here only so that part 1
doesn't block them. Places and items in the examples are made up.

A file:line reference is a fact read in the code for this spec on 2026-11-30 ("checked"); **(my reading)** marks an inference, and
"per the inventory" a fact taken from the inventory and not read again. "Spec" is docs/superpowers/specs/2026-10-15-annai-design.md; "the draft" and "the inventory" are the design notes of
2026-11-29 the user answered (kept on the build machine, not in the repo).

## The goal, in the user's words (2026-11-29, from the trip; obvious spellings corrected)

1. "plan for a drive / route / trip before hand, pre generate and download what shiori will say on what waypoint where (also maybe
   at what time) before we are out in the wild with maybe spotty internet. (deterministic or planned mode maybe we wanna call this)"
4. "for the plan ahead, we are bring in some inspiration from the app shaka guide. which I mean we can plan the drive, have spots
   along the drive, have places for food or other stuff pre-planned ( also have plenty of alternative options ) also maybe have
   turn by turn navigations? this way, user can tune the drive before hand, preview it, and on the day, even completely without
   internet, can still navigate and enjoy their day? albeit without as much flexibility / able to adapt to changes of when shiori
   is around. I assume shiori on the drive on the day just for adaptability, make sure everything is still on track, and can work
   async ( in the background ) to the user as well."
6. "with the plan mode/feature in mind, shiori should be more proactive. [...] combined with the plan ahead mode, maybe we will
   have more stuff for shiori to work with."
2. "try to reduce request sizes as much as possible, one way is through this feature, another is optimizations against voice and
   image and smart self compress etc."

2026-11-30, on points 2 and 3: "yeah measure after the plan ahead is done. and I expect the context for llm also probably need some
change now that plan ahead is one of the core features."

Standing (2026-11-12): "what I prefer is simple and robust solutions. Again that is #1 in our agent rules. DO NOT miss that. Clever
design sometimes also means accept known limitations early in design phase to avoid scope creeps and bring in more vectors".
2026-10-19: "we are an agent on the go possibly with spotty internet."

## The shape the user picked (2026-11-30, the design session, Q-BD)

"Pieces on plan items (Recommended)": a line of Shiori's, written ahead and kept on its plan item, said exactly as written at its
place or time, with no model and no network. **There is no mode**: a day is prepared when its items carry pieces. This replaces
"deterministic or planned mode maybe we wanna call this". No drive object, no map, no road route, no turn by turn in annai.

The user's other answers that bind part 1:

- Four limits accepted early, each asked on its own (drafted below as known limitations): (a) pieces, GPS and her voice only with
  annai in front, passed pieces waiting in the list, never read out behind the traveller; (b) no turn by turn in annai: one tap hands
  off to Apple or Google Maps, whose own offline maps cover no internet; (c) "No map for now (Recommended)": a numbered list with
  distances and Open in Maps; (d) no road route: spots are places Shiori picks, each its own plan item.
- CarPlay: "Yes, that worked": Maps ran on the car's screen while annai stayed in front on the phone.
- Voice and music: "Text, then clips (Recommended)": pieces go through today's voice first; clips made ahead come in part 5; no
  music built in.
- Where the day lives: "One tap away (Recommended)": an Itinerary button in the conversation's top bar; on a prepared day Driving's
  strip becomes the numbered list with each stop's piece.
- A piece due while a Live session is open: "annai, as written (Recommended)": annai says it itself, and Live is told it was said.
- The tap on Shiori: "Tap always talks (Recommended)": a later build, mock-ups first. Not in this spec.
- First build: "Pieces first (Recommended)": part 1, then 2, 3, 4, 5.

## The five parts, in build order

**Part 1, a piece on a plan item, said as written.** In full below.

**Part 2, the moments.** Two plan events annai has no event for today, "an item ended" and "free time before the next one" (checked
gap: the plan's own events are leave, late, off-plan, arrived, coming-up and linger, src/core/live/plan-watches.js:139-187), and skill
text for the user's examples: at the restaurant (its card, what to order), the meal over (what is next, when to leave), setting off
(what is along the way), time to burn. At each moment she speaks first: with a prepared piece if there is one, otherwise, with a
connection, in her own words. Part 1 leaves room for it: a piece rides on the plan watch of its moment and is said by one delivery
rule (below); part 2 adds two moments to the same watches, and if a moment needs words of its own on the item, part 2 adds that
field; nothing part 1 stores changes meaning.

**Part 3, alternatives.** A meal or a stop keeps a few other places, each with a line on why, and the hours she checked online
that evening, with the date (the offline pack holds no hours, ratings or menus: inventory §1.2). One tap swaps one in, as a patch, so
Undo works, and the directions, reminders and pieces follow because they are all worked out from the plan item. Part 1 leaves room:
an alternative can carry its own `piece`, which the swap's patch copies onto the item with its place and title; the watches follow
the item as they do any patch (checked: live mode reads the plan again on every plan file change, src/core/live/live.js:1180-1186).

**Part 4, Prepare the day, as one job.** A button on the Itinerary: Shiori walks the day, proposes spots, writes the pieces and
alternatives, and the offline pack downloads round the new stops by itself (the pack's stops are the plan items with a place,
src/core/pack/plan.js `planStops`, per the inventory). It can stop and go on. A turn nobody watches stops after 50 model calls today
(Spec §6.6, per the inventory), so a long day's job needs that sized from a real run. Part 1 leaves room: the job runs the skill part 1 adds
(prepare-a-day), so part 4 adds a button, its progress and its budget, not a second way to write pieces.

**Part 5, her voice made ahead.** Until then a piece goes through today's voice list (Koe's voice with a connection; without one,
the phone's own voice, if it speaks offline, or the card alone). Part 5 keeps a spoken clip per piece, made on Wi-Fi: a saved copy of
how the text sounds. No clip, or the text changed since: today's path. Part 1 leaves room: a piece is said through one call (the
reminder path's `voice.say`, below), and a clip is derived content kept beside its source, named by the hash of the words and the
voice (docs/lessons.md, 2026-10-28), so the plan item needs no clip field and part 5 changes one place. The phone-voice check
(does the phone's own voice lower the traveller's music?) belongs to part 5.

---

# Part 1: a piece on a plan item, said as written

## 1. What the traveller sees

The evening before, on Wi-Fi, they say "prepare tomorrow". Shiori walks tomorrow's plan, adds three spots along the coast road
(Kestrel Bridge, Gull Point, Hollow Creek viewpoint), and writes a piece for each, and one for lunch at Cliffside Diner. She says
what she prepared in a sentence. The Itinerary, one tap from the conversation's top bar, shows tomorrow as a numbered list: each stop
with its time, the distance to the next with Directions, and under each one with a piece its first sentence and **Say it**. A tap
on a row opens its details: the whole piece, when annai says it, Say it, Ask Shiori about this, and Change it. Tuning is asking her,
or Change it.

On the day, the phone is on the dashboard with annai in front and GPS on; Maps runs on the car's screen. Driving's strip lists the
next stops with their numbers, "2 · Kestrel Bridge ≈ 4 km · about 4 min", the first sentence of each piece under it. About a
kilometre before the bridge annai says its piece, word for word, in Koe's voice (with no connection, in the phone's own voice, or
on the card alone), and a "Prepared by Shiori" card shows it. The conversation keeps it as "Prepared by Shiori for Kestrel Bridge,
said aloud: …". Nobody was woken: no model request was made. On arriving at Cliffside Diner, annai says its piece.

They lock the phone past Gull Point. Nothing is said. Back on screen inside Hollow Creek's circle, annai says only Hollow Creek's
piece; Gull Point's waits in the Itinerary, where a tap says it.

## 2. The stored field: `piece`

**Format.** One optional field on a plan item (`/trip/plan/<name>.json`): `piece`, a string, the words annai says there, in the
traveller's language, as Shiori wrote them. Example:

```json
{ "id": "kestrel-bridge", "title": "Kestrel Bridge", "kind": "spot", "fixed": false,
  "start": { "at": "2027-04-02T10:20:00+02:00", "tz": "Europe/Oslo" },
  "place": { "name": "Kestrel Bridge", "lat": 12.3456, "lng": 98.7654 },
  "piece": "Coming up is Kestrel Bridge, the long white arch over the gorge. Look left as you cross: …" }
```

- **Schema:** `piece: { type: 'string', minLength: 1 }` in `PLAN_ITEM_SCHEMA` (src/plugins/core-schemas/schemas.js:44-58, checked).
  No maximum length (RULES #11: no cap until a real need; the skill asks for 20 to 40 seconds spoken). Every write and patch of a plan
  item is checked against the schema already (src/core/workspace.js:199, 291, 308-315, checked), so an empty or non-string piece is refused
  with the path and the reason, as any bad field is.
- **Why a string, and why on the plan item:** one field, one meaning (LESSONS.md); its moment comes from the item itself (§4), so no
  second field can disagree with it. On the item, everything that already follows the plan follows the pieces too: the reminders'
  watches (worked out from the plan whenever it changes, never stored: plan-watches.js:8-12, checked), the Itinerary, Driving,
  backups, Undo, the pack. No second list to keep in step (the draft's reason).
- **Writers:** Shiori, with `write` (a new item) and `patch` (`{ "piece": "…" }`; `"piece": null` removes it: patches are RFC 7396,
  src/core/patch.js:1-30, checked). The traveller, through Change it (the raw form). Koe cannot set it: its light changes on a plan
  item allow only start, end, notes and priority (src/core/koe/tools.js:7, 34, checked); a new flexible item Koe writes may carry one
  (tools.js:33), which is harmless.
- **Readers (new):** the plan's watches (§4), the Itinerary, an item's details, Driving's strip (§7), and Kokoro's now block (§9).
  One helper in src/core/plan.js answers "what is this item's piece and when is it said" for all of them (`pieceOf`, `pieceMoment`,
  §4): a shared answer goes in the module every reader already imports (docs/lessons.md, 2026-11-17 "The Plan reads an item's kind by
  the reminders' table").
- **Old files** have no `piece` and behave exactly as today. No migration, nothing written back.
- **Backups, export and import** carry plan files whole, so the piece goes with them (my reading of §12; the archive validates its
  manifest and events, not plan items: src/core/archive.js:312, 577, checked). What was said goes too: a firing is a `trigger.fired`
  entry in the conversation's log, and live mode reads what has fired from the log (live.js:1265-1267, checked), so a restored trip's
  pieces that were said stay said. An older annai reading a newer trip keeps the field and ignores it (the plan item schema forbids no
  extra field: src/core/schema.js:59 per the inventory), and reads `kind: "spot"` as an ordinary item (§3).

## 3. The kind for a pass-by spot: `spot`

A **spot** is a place passed on the road, not stopped at: a view, a bridge, a story. It is its own plan item with `kind: "spot"`, a
place, and the time Shiori expects to pass it.

- `KINDS` gains `spot: 'spot'` (src/core/plan.js:90-94, checked). A free-text kind that rules read is read through one table of its
  writers' words, and the writers are told the word (docs/lessons.md, 2026-11-17); a format's list of kinds takes a kind in the change
  where a reader learns it (LESSONS.md). `kindOf` (plan.js:103) then returns `'spot'`.
- **The plan's own reminders leave a spot alone** (src/core/live/plan-watches.js, the loop at :103-176): a spot gets no leave, no
  running late, no off-plan, no coming-up and no arrived. It gets only its piece's watch (§4), and only when it has a piece: a spot
  with no piece fires nothing (my call: a half-prepared spot stays quiet rather than waking her; part 2 decides whether a moment with
  no piece wakes her).
- **A spot is no stop before.** `prev` (plan-watches.js:160) is not set from a spot, so the next item's leave reminder, with no
  position, still counts from the last place they stop at, not from a viewpoint passed on the way (counting from the spot would make
  "Leave soon" come late, as the drive from there is shorter).
- **A spot is still a plan place for linger** (plan-watches.js:161, 179-187): stopping at a viewpoint the plan names is not "somewhere
  that isn't on the plan".
- **On the screens** a spot is an ordinary row ○ (flexible); its details name its kind "Along the way" (`BOOKING_KINDS`,
  src/ui/format.js:124-127, as `meal` has a word). Driving's directions skip spots (§7.3).
- **Readers that don't change:** the Plan's rows and sets (`planRows`: a spot is in neither `THINGS` nor `CARRIERS`, plan.js:111-121),
  the calendar export (a spot is an event at its time, like any timed item), the offline pack (a spot with a place is a pack stop like
  any item; the pack has no size cap by design: docs/lessons.md, 2026-11-20), Replay's stamps (only arrivals earn one:
  src/core/after/stamps.js:17-19, checked).

## 4. When a piece is said

`pieceMoment(item)` in src/core/plan.js, one answer for the watches and the screens:

| The item | Its piece is said | Event |
|---|---|---|
| `kind: "spot"` with a place | on coming within `SPOT_M` (1000 m) of it | `near` (new) |
| any other item with a place | on arriving, by the plan's existing arrival rule (within 300 m, an airport 2 km; stopped there 2 min, or inside 5 min) | `arrived` (existing) |
| an item with no place | at its start | `start` (new) |
| no valid start, or `kind: "all-day"` | never by itself: it waits in the list | none |

Only timed items have plan watches at all (plan-watches.js:79-83, checked: untimed and all-day items are filtered out), so a piece
needs its item's start. Each piece is said at most once: these watches are spent once fired, whatever later moves the item, as
arrived is today (`forAt` binds only leave, late and coming-up to a time: live.js:1883-1886, checked).

**`arrived` carries the piece of a stop.** An item with a place and a piece keeps its `arrived` watch; its fallback becomes the piece
and it is marked `prepared` (§5). So the arrival still does everything it does today (running late and off-plan stop at it:
plan-watches.js `m.fired(…arrived)`; a catch-up drops the item's leave line when it fires: live.js:1154-1158; it still earns a stamp),
but it wakes nobody: the piece is what she prepared to say there. Today an arrival's offline words are "place: title. notes"
(plan-watches.js:154); with a piece, the piece replaces them.

**`near`, a spot's circle.** Fires when, with a fix of now (not a catch-up's first look: `now(m)`, plan-watches.js:289), as accurate as
arrived asks (`fix.accuracy <= max(radius, 200)`, plan-watches.js:357), the traveller is within `SPOT_M` of the spot, inside the
arrival window (from `WINDOW_MIN` before its start until its end, else `WINDOW_MIN` after its start: plan-watches.js:49, 356). It
needs no crossing: being inside now is "the piece for where they are now", so annai opened inside a circle says it, and a spot passed
while annai was away, now behind them, never fires.

**`start`, a time.** Fires from the item's start until `WINDOW_MIN` after it (its clock's next time is its start, as `NEXT` gives coming-up its due time:
plan-watches.js:421). With no place it needs no GPS: plan watches are looked at with GPS on or off (live.js:1611-1615, checked).

**`SPOT_M` = 1000 m.** No source gives how far ahead a drive-by guide should speak (Shaka publishes no distances; its users complain of
cues "right on top of the stop": inventory §4). The number: at 80 km/h, the speed annai's travel estimate gives long drives (Spec §11.3,
the user's pick 2026-11-16 "Faster on long drives"), 1 km is 45 s of road, about a piece of 20 to 40 s (the skill's length) plus a few
seconds for a fix and a voice to start, so the piece ends near the spot; and it still reaches a spot up to about 1 km off the road. At
50 km/h it is 72 s ahead. **Revisit: measured on one real drive** (the trace's fixes against when each piece was said and when the
spot was nearest), then set from that. The skill keeps spots 2 km apart and 1 km from a stop (§8.2), because a circle this size
around a spot just after a stop would fire at the stop.

**Window and late reuse existing numbers:** the arrival window (`WINDOW_MIN`, 180 min, plan-watches.js:49) for when a place on the plan
counts, and the catch-up's lateness (`LATE_MS`, 2 min, live.js:71) for when a time piece is late (§6). One rule each, nothing new.

## 5. Said as written

**The rule:** a firing that carries a piece is said by annai itself, exactly as written, the same way online and offline, and wakes
nobody: no model request, no voice request beyond the speech-out list's, no wake held for when the connection comes back.

**The path is the one that says reminders offline today.** Offline, `#deliver` calls `agent.remind(fallbacks, scope)` and holds the
wake text for later (live.js:1717-1721, checked); online it wakes the model with the fallbacks as a backup (live.js:1724). For a
prepared firing, `#deliver` takes the offline branch's `remind` online too, and never the wake or `#held`:

- `planWatches` gives the watch that carries a piece (arrived, near, start) `fallback: <the piece>` and
  `prepared: { path, title }` (the item's file, such as `/plan/kestrel-bridge.json`, and its title as it stands) and no `say` (a
  `say` would make annai's own words from the plan's data instead: `plainReminder`, plan-watches.js:265).
- `#made` logs it as today, with `prepared: true` in the `trigger.fired` data (live.js:1658-1664).
- `#deliver` splits each conversation's firings: prepared ones go to `agent.remind(list, scope, { aloud: true })` (both branches,
  the open conversation and another one, online or offline); the rest go on as today. A conversation left with no other firing and
  no opened notification gets no wake at all, a catch-up's too (today `#endCatchUp` delivers whenever anything fired: live.js:1159).
- The reminder carries `{ watch, text, prepared }`: `reminderData` keeps `prepared` (src/core/agent/loop.js:273-276); the
  `Reminder` type gains it (loop.js:48). `planned()` is false for it (plan-watches.js:257: a piece is Shiori's words, not annai's), so
  the card, the voice and the conversation line read it as a model's words, plain (`plainWords`: a link by its name, no marks).
- `Agent.remind` (loop.js:2165-2181) titles its card "Prepared by Shiori" for a prepared reminder (one title for every piece, so a
  drive's cards fold into one stack, Spec §16.1), says the words aloud with voice on, and writes the `reminder` entry with
  `prepared`. It opens no microphone (it calls `voice.say`, which says and doesn't listen: my reading of loop.js:2177 and
  voice.js:439-443).
- `Halves.remind` (src/core/agent/halves.js:1338-1346) today drops the options when it hands to Kokoro's `remind`; it passes `aloud`
  through for prepared reminders, and tells an open Live session (§6.2).

**Several in one look** are said in the plan's order (the watches' order: plan-watches.js sorts items by time, :83), each queued
behind the last by the speaker.

**How Shiori learns it was said:** at her next wake, from the `reminder` entry, as she learns of a reminder said offline today
(src/core/agent/transcript.js:402-409, checked: "[annai] Shown and said aloud by annai itself, since you couldn't be reached: …").
A prepared entry gets its own line, which names the piece and doesn't carry its words (§9):

`[annai] annai said aloud by itself, word for word, the piece you wrote ahead for "Kestrel Bridge" (/trip/plan/kestrel-bridge.json): the user has it, don't say it again.`

("showed by itself" with voice off.) Koe, on a chat model, reads the same entry: Kokoro's entries reach Koe's transcript through
`koe.observe` (halves.js:299-303, checked). Kokoro's 3-minute review counts Koe's own lines (halves.js:1430-1433, checked), so a piece
said by annai doesn't start one (my reading; a test pins it, §12).

**What a prepared reminder never does:** it is never owed (no wake record carries it, so nothing at the next open shows it again:
transcript.js `#owing`, :437-448, settles and adds nothing for a `reminder` entry), never goes to the push relay (the relay mirrors
time watches and the plan's leave and coming-up only: live.js:604-617, checked), and never counts against wakes per hour or quiet hours
(nothing wakes). Quiet hours don't hold it, as they don't hold a reminder annai says itself (Spec §11.3).

**The Trace** shows the firing's line with "as written" (src/ui/screens/trace.js:252) and the reminder's as today (:253).

## 6. Where the traveller is, and who else is talking

### 6.1 Only with annai in front; coming back

- **Out of view nothing is said.** Off screen live mode stops its GPS and its clock (live.js:1068-1072, checked), but a look can
  still run hidden (a plan file read again: live.js:1180-1186, `#check` has no visibility test, :1417-1418), and a catch-up the page
  leaves before its fix ends and delivers then (live.js:1073); a piece made there would be spent where nobody heard it. So a prepared
  firing is made only with the page in view (`this.shown`, live.js:103): `#look` passes over prepared watches while hidden, and a
  catch-up ended by the page going away drops the prepared firings it collected, unmade, so the next look finds them again (a
  catch-up only collects until it ends: Spec §11.4).
- **Coming back on screen** (the catch-up, live.js:1125-1160, Spec §11.4): only the piece for where they are now is said.
  - A spot: its `near` fires only from a fix of now, never from the catch-up's first look from where they were (§4), so only a spot
    they are inside now speaks; one passed while away never fires.
  - A stop: `arrived` is inferred on coming back only when they are there now (plan-watches.js:368-369), as today.
  - A time piece the catch-up finds due: said when it is under `LATE_MS` late; at `LATE_MS` or more it is made (logged as fired, so it
    never comes again) and not said, as `#endCatchUp` already drops a leave line made in the same catch-up as its arrival
    (live.js:1154-1158). The words of a moment ("in ten minutes the sun sets behind the point") are wrong said late.
  - Passed pieces wait in the Itinerary, to tap (§7). Nothing marks them; the list is in time order, and Next shows where the day is.
- **GPS off:** no piece at a place is said (no fix); a time piece still is.

### 6.2 With Live open (Koe · Realtime)

The user's pick: annai says it as written; Live is told it was said.

- **annai says it:** `remind` with `aloud: true` already says a reminder "even with a live session's voice in use, which holds back and
  doesn't listen meanwhile" (loop.js:2160-2164, checked), and a live session lets nothing of its own play or be heard over annai's
  other voice (`#otherVoice`, src/core/koe/live.js:439-442, checked). If her turn's sound is playing when the piece comes due, annai
  waits for that turn to end (bounded by the session's own turn-end rules) and then says it, never over her (open question 6).
- **Live is told:** once said, Halves sends the open session a text turn by the trigger path (`live.wake` with no fallbacks,
  koe/live.js:998-1008, so nothing is owed), carrying the words, so it can answer about it at once without reading the file mid-conversation:
  `[annai] annai has just said this to the user itself, word for word, written ahead for "Kestrel Bridge": "…". It is said: call
  already_told and say nothing more; if they ask about it, answer.` (`already_told` is the live tool for "nothing to add":
  src/core/koe/instructions.js:22, 54). The wording is checked on real Gemini Live before merge (§12.3).

### 6.3 Voice modes, music, no voice, no connection

The piece goes through the reminder path, so it does what a reminder said offline does today, in every mode (my reading of
loop.js:2165-2181 and the voice spec, Spec §10):

| Situation | The piece |
|---|---|
| Voice off | the card and the conversation line, nothing said |
| Voice on, Koe · Chat (the default since 2026-11-29), one Shiori or two halves | said through the speech-out list: Koe's voice with a connection; with none, the next entry that speaks (the phone's own voice last, if it speaks offline: unverified on an iPhone, inventory §1.5) |
| Live open | §6.2 |
| Keep my music playing on | said as `ambient`: over the traveller's music at its full volume, not lowered, and silent in silent mode (Spec §10.1) |
| Keep my music playing off | said as `playback`: it pauses their music, which doesn't come back by itself (Spec §10.1, the user's report of 2026-11-21) |
| No voice that can speak (none set, all failing, sound not yet unlocked) | the card and the line; sound needs one tap in annai after it opens (iOS, Spec §10.1 "Audio unlock"), and a piece before that tap is a card only |
| No connection | the same as online: that is the rule |

## 7. On the screens

### 7.1 The Itinerary (src/ui/screens/plan.js)

- **Numbered on a prepared day.** A day tab in which any plan item carries a piece numbers its rows that have a place (plan items and
  bookings, never a set's quiet line), 1 to N in the order drawn. The numbers are worked out once, in core (a `stopNumbers(rows)` beside
  `planDays` in plan.js), and Driving shows the same ones (RULES #10). Other days are drawn as today. This is the "numbered list with
  distances and Open in Maps" of limit (c): the legs already show the distance and Directions (plan.js:229-238, checked) and the
  details Open in Maps (item.js:53).
- **The piece under its row:** its first sentence, at most about 80 characters (`brief`, src/ui/screens/talk.js:215-219, exported for
  this: the length the conversation already gives "a watch's name in a line"), with `dir` and `lang` as her words get, and a **Say it** button.
  The row stays a link to the details (plan.js:187). Rows of items Shiori changed keep their Undo chips (plan.js:191-196): a prepared
  day may show many, which is today's rule for her changes.
- **Say it** says the piece through the app's voice (`Voice.say`, voice.js:439, the call Settings → Voice's Test makes:
  src/ui/screens/voice.js:75), with voice on or off (a direct ask), and writes nothing. A failure is told as the Test's is.

### 7.2 An item's details (src/ui/screens/item.js)

A section "What Shiori says here", after Notes: the piece in full, a line on when (from `pieceMoment`): "When you arrive", "When you
come within 1 km" (the Distances setting's unit, `distance()` in format.js), "At 17:10", or "Not said by itself: it has no time";
under it "annai says it by itself while it is on screen, with GPS on." (no GPS words for a time piece); and Say it. Ask Shiori
about this and Change it stay as they are (item.js:52-55): tuning is asking her, or Change it.

### 7.3 Driving (src/ui/screens/drive.js)

- **The strip** (drive.js:73-90, `routeStrip`, src/core/now.js:39-46) keeps its length, the next three stops with a place (now.js `limit
  = 3`, so the maps card and the big quick-ask buttons stay on the first screen). On a prepared day each stop shows its number from
  `stopNumbers` before its name, and its piece's first sentence and Say it under its distance; its name opens its details.
- **Directions skip spots.** The maps card and "How long?" (drive.js:86-90, 25) take the next stop that isn't a spot: a link to a
  viewpoint passed on the road would route through it, or off the road to it. The strip still lists the spots.
- **The latest card** shows a said piece as its conversation line, since Driving draws `reminder` entries already (drive.js:17, 2).

### 7.4 The conversation

- **An Itinerary button in the top bar,** always, in every trip's conversation (`me`'s has none): `talk-head` (talk.js:683-687) gains
  it between the name and ⋯, opening `#/trip/<id>/plan`, the sheet the Next line opens (talk.js:713-733; timeline home design, "The
  conversation"). The Next line stays.
- **A said piece's line:** "Prepared by Shiori for Kestrel Bridge, said aloud: …" ("Prepared by Shiori for Kestrel Bridge: …" when
  shown only), its words drawn as her cards' are (`reminderParts` and `reminderWords`, talk.js:193-210).
- **Its card:** "Prepared by Shiori", the piece as plain words (§5).

## 8. How Shiori writes pieces

### 8.1 No new tool

She writes a spot with `write` and a piece with `patch`, the paths every plan item takes: checked by the schema, kept in the file's
history, undone from the Itinerary's chips. A dedicated tool would be a second way to write the same field.

**Her instructions** (src/core/agent/instructions.js, `CORE`), one line after the plan item example (one restart of every provider's
cache at the release: the file's own warning, instructions.js:2-4):

`- A plan item may carry "piece": words you wrote ahead that annai says there by itself, word for word, with no model: on arriving, for kind "spot" (a place passed on the road) on coming within about 1 km, or at its start when it has no place. You aren't woken for it. The prepare-a-day skill says how to write them.`

### 8.2 The new skill: skills/prepare-a-day/SKILL.md

Its name is the role ("prepare tomorrow"). `BUILT_IN` gains it (src/plugins/skills/index.js:10), with the manifest's description.
Proposed text, to be checked on a real model before merge (§12.3):

```markdown
---
name: prepare-a-day
description: "When the user asks you to prepare a day or a drive ahead (\"prepare tomorrow\"): spots along the way, and the words annai says at each stop and spot by itself, with no model and no connection."
---
# Preparing a day

A plan item can carry a piece: words you write now that annai says by itself on the day, word for word, with no model and no connection. annai says an item's piece:
- on arriving, for an item with a place;
- on coming within about 1 km of it, for a spot: kind "spot", a place passed on the road, not stopped at;
- at its start, for an item with no place.
It says them only while annai is on screen, with GPS on for those at a place. A piece passed while annai was away is not said later: the user can read and hear every piece in the Itinerary. You are not woken for a piece; the conversation shows you that annai said it.

## When
When the user asks, the day before, while there is a connection. One day at a time.

## Walking the day
1. Read the day's plan items (/trip/plan/) in time order.
2. For each drive between two stops, look along the way: nearby at points every 10 to 20 km on the line between them (sights; food when a meal falls on the drive), guide for the area, web_search for what you need to be sure of. Keep the few things worth a word: a view, a story, a stop that fits. Fewer and good beats many.
3. Add each as its own plan item: kind "spot", fixed false, its place with lat and lng, and the time you expect to pass it as its start, so the day stays in order. Keep spots at least 2 km apart and 1 km from a stop: closer, their pieces run into each other; say both in one piece. Somewhere they will stop and spend time is an ordinary item, not a spot.
4. Write a piece on each spot, and on each stop where something is worth saying on arriving: what to look at, what to order, how long to allow, what comes next and when to leave.
5. A new spot is one write. A piece on an item already there is one patch: patch({ path: "/trip/plan/<item>.json", changes: { piece: "…" } }); piece: null takes one off.

## Writing a piece
- In the user's language (the Languages section), as you would say it aloud: plain sentences, no lists, links or marks.
- Short: 20 to 40 seconds spoken. A spot's piece starts about 1 km before it: say first what it is and where to look, then the story.
- It is said with nothing checked on the day: no "now", "currently" or "open today"; hours you checked say the day you checked them. No questions and no promises: nothing that needs an answer.
- Each piece stands alone: it may be heard alone, or read later in the list.
- Don't invent facts, hours or prices: only what you found or are sure of.

## After
Tell the user in a sentence or two what you prepared, and that the Itinerary shows every piece to read, change or hear. When the plan changes later, patch a piece that no longer fits (a time it names, what comes next), or take it off.
```

The numbers in it: 1 km is `SPOT_M` (a test pins the two together, as builtin-skills.test.js pins plan-a-trip's kind line); 20 to 40
s from §4; 10 to 20 km is the driving companion's narration spacing (skills/driving-companion/SKILL.md); 2 km apart is a circle plus
a 40 s piece at 80 km/h (890 m), rounded up.

### 8.3 Two skills change

- **skills/driving-companion/SKILL.md**, under "When driving starts": `- On a prepared day (the day's plan items carry pieces), set no
  moved or every watch for narration: the pieces are the narration, and annai says them without you. Keep the activity watch.` Its
  moved watches wake her every 10 to 20 km (the skill, checked); on a prepared day they would repeat the pieces and spend the requests
  point 2 asks to save (my reading).
- **skills/replanning/SKILL.md**, a step 6: `- A moved or swapped item's piece may no longer fit (a time it names, what comes next):
  patch it, or take it off with piece: null.` (The draft: online, she "rewrites the pieces that no longer fit".)

## 9. Her context on a prepared day

The user, 2026-11-30: "I expect the context for llm also probably need some change now that plan ahead is one of the core features."
What a request carries of a prepared day, and what it leaves out to keep requests small:

**Carried:**
- **Kokoro's now block, "next in the plan"** (the next 5 items: src/core/agent/context.js:177-190, 228) gains a `piece` column, `yes`
  for an item with one: she knows which coming items speak for themselves and where to read the words. A few bytes a request.
- **The conversation:** one short line per piece said (§5), naming the item and its file, not the words.
- **Live Koe** gets the words of a piece said during its session (§6.2), to answer about it at once; a live session is short.

**Left out:**
- **The words of a said piece**, from the model's transcript: they are in the plan file the line names, read when she needs them (one
  `read`). Arithmetic (my reading, not measured): a day of 30 pieces of about 500 characters would add about 15 KB to every request by
  the evening, sent over a mobile link on each request; the line keeps it to about 150 characters a piece (about 4 KB). The traveller still sees the
  words in the conversation (the entry keeps them).
- **Unsaid pieces and other days' pieces:** only in the plan files. The snapshot carries no plan (context.js:39-74), and this adds
  none.
- **Koe's `<today>` view** (src/core/koe/context.js:31-73) is unchanged: no pieces. Its 2000-character cap (`VIEW_MAX`, :7) cuts rows
  from the end, so a day with many spots pushes tomorrow's rows out sooner (my reading); left as is until the measurement the user
  asked for.
- **Requests not made at all:** no wake per spot or stop with a piece (§5), and on a prepared day no narration watches (§8.3). This is
  the part of point 2 this feature brings; how much it saves is measured after plan ahead, as the user asked.

## 10. Numbers and their reasons

| Number | Value | Reason | Revisit |
|---|---|---|---|
| `SPOT_M` | 1000 m | 45 s of road at 80 km/h (Spec §11.3's long-drive speed, the user's pick 2026-11-16), a 20 to 40 s piece plus a fix and a voice's start; reaches a spot about 1 km off the road | measured on one real drive |
| a spot's window | `WINDOW_MIN`, 180 min either side of its start (or to its end) | the plan's arrival window (plan-watches.js:49), one rule for when a place on the plan counts | the real drive |
| a time piece's window | its start to `WINDOW_MIN` after | the same window; an old trip's pieces never fire at a restart | with part 2 |
| late, not said | `LATE_MS`, 2 min | the catch-up's own "late by" (live.js:71) | the real drive |
| fix accuracy | `max(radius, 200)` | arrived's rule (plan-watches.js:357) | the real drive |
| a piece's length | 20 to 40 s spoken (skill) | ends within `SPOT_M` at 80 km/h | the real drive |
| spots apart | 2 km, and 1 km from a stop (skill) | a circle plus a 40 s piece at 80 km/h (890 m), rounded up | the real drive |
| the strip | next 3 stops | `routeStrip`'s existing limit (now.js:39) | open question 2 |
| a piece's line in a list | first sentence, about 80 characters | `brief` (talk.js:215-219) | — |

## 11. Not in part 1

The moments (part 2), alternatives (part 3), the Prepare the day button and job (part 4), clips (part 5), the tap and the Stop button
(their own build, mock-ups first), any map, any road route or turn by turn, pieces through the push relay (limit (a)), marks for
said or missed pieces in the list.

---

# The four accepted limits, as known-limitation drafts

For the main session to write into docs/limitations.md once part 1 merges (each was asked on its own and accepted; the approved field
gives the pick as recorded in docs/progress.md, Q-BD, U166). Each also gets a line in the README's Itinerary section (RULES, "Known
limitations").

### A prepared piece is said only while annai is on screen, and one passed while it was away waits in the Itinerary
- **Kind:** known limitation.
- **What the traveller sees:** annai says a piece only while it is on the phone's screen, with GPS on for a piece at a place. With
  another app in front (Maps on the phone) or the phone locked, nothing is said or shown then. Back on screen, annai says only the
  piece for where they are now: a spot whose circle they are in, a stop they are still at, or a time piece less than 2 minutes late.
  The pieces passed meanwhile are never said by themselves: they stay in the Itinerary, where Say it says one. With GPS off, no piece
  at a place is said. Navigation goes on the car's screen (CarPlay or Android Auto) with annai in front on the phone, or a passenger
  holds the phone.
- **Why:** an iPhone web app gets no position in the background and annai is silent off screen (the entry "With another app in front,
  annai only sends its time reminders, as notifications"); reading out places already behind the traveller is what Shaka Guide's users
  complain of (inventory §4); only a native app could do more.
- **Revisit when:** WebKit gives an installed web app its position in the background, a native shell is built, or a real drive shows
  many pieces missed this way.
- **Approved:** 2026-11-30, the user's pick in the design session (Q-BD, U166), limit (a) accepted as recommended: "pieces, GPS and
  her voice only with annai in front, passed pieces waiting in the list"; and "Yes, that worked" (Maps on the car's screen with annai
  in front on the phone).

### annai gives no turn by turn: Directions open Apple Maps or Google Maps
- **Kind:** known limitation.
- **What the traveller sees:** no spoken turns and no route in annai. Directions (the Itinerary's legs, Driving's maps card, an item's
  Open in Maps) open Apple Maps or Google Maps to one stop; Driving's go to the next stop that isn't a spot. With no connection, they
  navigate with the offline maps downloaded in that app, which annai can't download or fill.
- **Why:** turn by turn needs a road graph, a router, spoken turns and re-routing, with annai in front the whole drive, and nothing
  ready-made does it offline in a web app (inventory §3.6); the vision: "annai does not replace navigation".
- **Revisit when:** a maintained router runs in the browser on offline data, or the user asks again.
- **Approved:** 2026-11-30, the user's pick in the design session (Q-BD, U166), limit (b) accepted as recommended: "no turn by turn in
  annai, it hands off to Apple or Google Maps". It answers their "also maybe have turn by turn navigations?" (2026-11-29).

### annai draws no map for now: the day is a numbered list
- **Kind:** known limitation.
- **What the traveller sees:** a prepared day is a numbered list of its stops, with the distance between them, Directions and Open in
  Maps; no map of the stops or the road.
- **Why:** a map needs a map library, a tile source and offline storage nobody has measured for a drive; OpenStreetMap's own tiles may
  not be kept offline (inventory §3.5).
- **Revisit when:** the user asks for a map; the first step would be the day's stops as numbered dots drawn the way Replay draws a
  route, with no tiles.
- **Approved:** 2026-11-30, the user's pick in the design session (Q-BD, U166): "No map for now (Recommended)". It answers their
  "which I assume we will need a map in the app for that?" (2026-11-29).

### annai knows no road: spots are places Shiori picks
- **Kind:** known limitation.
- **What the traveller sees:** annai knows straight lines between stops, not the road. A spot along a drive is a place Shiori picked
  and wrote as its own plan item, and its piece is said on coming within 1 km of it; a spot the road passes farther from is never said
  by itself (it waits in the Itinerary). Distances are straight lines, and the offline pack follows the straight line between stops,
  3 km either side.
- **Why:** a road needs a routing source (an online call at plan time, or a router); spots every few kilometres keep the straight
  lines near the road (the draft's reading, to check on one real drive).
- **Revisit when:** the real drive shows spots missed, or the pack short along the road.
- **Approved:** 2026-11-30, the user's pick in the design session (Q-BD, U166), limit (d) accepted as recommended: "no road route,
  spots are places".

---

# Every place the change must reach

**Stored data and its readers**
- src/plugins/core-schemas/schemas.js: `piece` in `PLAN_ITEM_SCHEMA`.
- src/core/plan.js: `spot` in `KINDS`; `pieceOf(item)` (the trimmed string, or ''), `pieceMoment(item)` (§4), `stopNumbers(rows)` (§7.1).
- src/core/live/plan-watches.js: a spot's watches (none of the plan's reminders; `near` with a piece; no `prev`; still in linger's
  places); `arrived` carrying a stop's piece; `start` for a placeless item's; `prepared` on those watches and no `say`; `SPOT_M`;
  `CHECK`, `NEXT` and `DESCRIBE` entries for `near` and `start`; `planned()` false for a prepared reminder.
- src/core/live/live.js: `#look` passes over prepared watches while hidden; `prepared: true` in `trigger.fired` (`#made`); `#deliver`'s
  split, no wake and no `#held` for them; `#endCatchUp` drops a late time piece (made, not said), leaves prepared firings unmade when
  the page going away ended it, and delivers no empty wake.
- src/core/agent/loop.js: `Reminder.prepared`, `reminderData`, `remind`'s card title.
- src/core/agent/halves.js: `remind` passes `aloud` for prepared ones and tells an open Live session.
- src/core/agent/transcript.js: the prepared entry's line for the model (§5), both halves.
- src/core/agent/context.js: `nextPlanItems` and `nowBlock`'s `piece` column.
- src/core/agent/instructions.js: the `CORE` line.
- src/core/now.js: what Driving's directions take (the next stop that isn't a spot).

**Skills**
- skills/prepare-a-day/SKILL.md (new); skills/driving-companion/SKILL.md and skills/replanning/SKILL.md (§8.3).
- src/plugins/skills/index.js: `BUILT_IN` and the manifest's description; then `npm run stamp` so shell.json lists the new file and the
  service worker keeps it for offline use (checked: shell.json lists each SKILL.md).

**Screens**
- src/ui/screens/plan.js (numbers, the piece line, Say it), src/ui/screens/item.js (the section), src/ui/screens/drive.js (numbers,
  pieces, directions skip spots, names open details), src/ui/screens/talk.js (the top bar's Itinerary button; the prepared line in
  `reminderParts`; `brief` exported), src/ui/format.js (`spot`'s word), src/ui/screens/trace.js ("as written"), src/ui/base.css (the
  numbers and the piece line).

**Words, in the four languages** (English source; l10n/ja.json, l10n/zh-Hans.json, l10n/zh-Hant.json; the strings check passes): "Prepared
by Shiori"; "Prepared by Shiori for {title}: {words}" and "…, said aloud: {words}"; "Along the way"; "What Shiori says here"; "When you
arrive"; "When you come within {distance}"; "At {time}"; "Not said by itself: it has no time."; "annai says it by itself while it is on
screen, with GPS on." and "…while it is on screen."; "Say it"; "as written"; the skills plugin's new description. The skill's and the
model's lines stay English (Shiori's instructions are English; her words come in the user's language: docs/lessons.md, 2026-11-14).

**Backups, import, the Trace:** nothing to change beyond the Trace's label (§2); a test pins the round trip (below).

**Docs**
- The main spec: §4.4 (a plan item's `piece`), §6.3 (the now block's column), §7.2 (Koe's light changes don't take `piece`), §11.3
  (plan items' watches: spots, pieces, said as written), §11.4 (the catch-up and pieces), §11.5 (narration on a prepared day), §16.2
  (the Itinerary's numbers and pieces, item details, Driving, the conversation's top bar), §19 (the built-in skills).
- docs/superpowers/specs/2026-11-04-timeline-home-design.md, "The conversation": the header's Itinerary button.
- README, "Itinerary and bookings": a prepared day, and one line for each of the four limits.
- docs/limitations.md: the four entries above (the main session). docs/progress.md: part 1's row (the main session).
- No lessons entry: nothing that exists changes its meaning; the new field and kind are listed in the hand-back's Calls to confirm.

---

# 12. Tests

## 12.1 Unit (test/unit)

- **live-plan-watches.test.js:** a spot with a piece has only `near` (no leave, late, off-plan, coming-up or arrived); a spot with no
  piece has none; a fixed item after a spot counts its leave from the stop before the spot; a spot's place is in linger's places; an
  item with a place and a piece has `arrived` whose fallback is the piece, with `prepared` and no `say`; a placeless one has `start`;
  untimed and all-day ones have none; `near` fires inside 1 km with a fix of now in the window, not on a catch-up's first look, not
  with a fix less accurate than the circle, not outside the window, and once; `start` fires from its start to `WINDOW_MIN` after.
- **plan.test.js:** `KINDS` has `spot`; `pieceOf`, `pieceMoment` for each row of §4's table; `stopNumbers` numbers only prepared days.
- **live engine** (the kit in test/unit/live-kit.js): online, a piece calls `remind` with `aloud: true` and makes no wake and no model
  call; offline the same, and the connection coming back wakes nobody for it; a look while hidden doesn't make it, and a catch-up the
  page leaves before its fix leaves it unmade, found again at the next look; a catch-up inside a spot
  says it, a spot passed while away never fires (also after coming back), a time piece 2 min late or more is logged and not said, one
  under is said; a catch-up that made only pieces delivers no wake; the next item's arrival still stops its running late.
- **agent and halves:** a prepared reminder's card title, plain words (marks gone, a link by its name), entry data with `prepared`;
  Halves passes `aloud`; with a live session open, annai's voice says it and the session gets the told turn with no fallbacks; a piece
  starts no 3-minute review.
- **transcript:** the prepared line for Kokoro, one Shiori and Koe names the item and its path and not the words.
- **context:** `nowBlock`'s `piece` column.
- **builtin-skills.test.js:** `BUILT_IN` with prepare-a-day; each quoted kind word in it is in `KINDS`; its "1 km", and the `CORE`
  line's, is `SPOT_M`.
- **schema.test.js:** `piece` must be a non-empty string; a `null` patch removes it.
- **now.test.js:** Driving's directions skip a spot.
- **archive.test.js:** a plan item with `piece` and `kind: "spot"` survives export and import, and its `trigger.fired` with it.
- **strings and l10n tests:** the new words in ja, zh-Hans and zh-Hant.

## 12.2 End to end (test/e2e)

A new **plan-ahead.spec.js**, with a trip of made-up places whose day carries pieces, and the trip simulation (src/core/live/simulate.js)
driving a made-up itinerary with an offline stretch and a locked stretch, as the bundled simulation has:
- The Itinerary numbers the prepared day (not another day), shows each piece's line, and Say it speaks through the speech stub.
- An item's details show the piece, the right when line for a spot, a stop and a time, and Say it.
- The conversation's top bar has Itinerary; it opens the sheet, and phone Back closes it.
- Driving numbers its strip, shows the pieces, and its directions go to the next stop that isn't a spot.
- Passing a spot online: the "Prepared by Shiori" card, the words said, the conversation line, and **no model request** (the stand-in's
  count). The same offline. Locked past one spot and back inside the next: only the next is said.
- With Live open (the realtime stand-in): annai says it, the session gets the told turn, and nothing of the session plays over it.
- In each language, the new words.

Run with them, unchanged: plan.spec.js, drive.spec.js, now.spec.js, live.spec.js, live-koe.spec.js, koe-modes.spec.js,
voice-talk.spec.js, voice-modes.spec.js, roundtrip.spec.js, after-simulate.spec.js, l10n.spec.js, trace.spec.js.

## 12.3 Real things (RULES #12)

- **The skill on a real model** before merge: "prepare tomorrow" on a made-up trip; she adds spots of kind "spot" with places and
  times, writes pieces in the user's language within the length, uses no "now" words, and keeps the spacing. In Japanese too
  (docs/lessons.md, 2026-11-14: instructions in English for answers in another language).
- **The told turn on real Gemini Live** before merge: Koe says nothing to it (calls `already_told`), and answers a question about it.
- **One real drive** after release, the user's: the circle's size (§4), the spacing, and whether pieces were missed off screen.

The command: `npm run check` (types, unit tests, size, stamp, catalog, strings), then the e2e specs above with Playwright.

---

# Open questions for the main session

Each with my recommendation first. None changes what the user picked, except where marked.

1. **A said piece's words in the model's transcript.** (a) The line names the item and its file, not the words (recommended: about
   10 KB less per request by a prepared day's evening, my arithmetic in §9; she reads the file when asked; point 2 asks for small requests,
   and the user asked to measure first). (b) The words, as a reminder said offline carries today: Koe on a chat model could answer
   "what was that about?" without passing it to Kokoro. The measurement the user asked for can settle it later.
2. **Driving's strip on a prepared day.** (a) The next three stops, numbered, each with its piece's first sentence (recommended: the
   quick-ask buttons and the maps card stay on the first screen). (b) Every remaining stop of the day. The pick's words, "Driving's
   strip becomes the numbered list with each stop's piece", allow both; (b) is the closer reading of "the numbered list" if the user
   meant the whole day.
3. **The Itinerary button in part 1.** (a) Build it with part 1 (recommended: one link, and part 1 is what makes the Itinerary the
   day's screen). (b) Leave it to its own row ("The Itinerary one tap from the conversation").
4. **A spot with no piece.** (a) Fires nothing (recommended: a half-prepared spot stays quiet; no request). (b) Wakes her on nearing, as
   an arrival without a piece does: "otherwise, with a connection, in her own words" is the draft's rule for part 2's moments, so part
   2 may want it.
5. **The driving companion on a prepared day.** (a) No moved or every narration watches; the pieces narrate (recommended, §8.3). (b)
   Leave the skill: she narrates live too, more requests and talk.
6. **A piece due while Live Koe's sound plays.** (a) annai waits for her turn's end, bounded by the session's own turn-end rules, then
   says it (recommended: the pick says annai says it; it doesn't say to cut her). (b) It cuts her, as an urgent reminder does.
7. **A piece due while a microphone listens** (the 8 s after her question, or a tap's listening). The offline branch today says a
   reminder through the speaker whatever listens (my reading; one shape is the known limitation "A reminder can be said while a
   microphone the user opened by a tap listens for annai's card"). (a) The builder checks it in voice-talk.spec.js; if a piece cuts the
   listening or is heard as the traveller's words, it waits for that listening to end, by the rule Spec §11.3 gives reminders that come
   due while a question waits (recommended). (b) Accept it as today's offline behaviour.
8. **A time piece found late by a catch-up.** (a) Not said once 2 min late; it waits in the list (recommended: a moment's words are
   wrong said late, and limit (a) says passed pieces wait). (b) Said late, as a time reminder is, "late by N min".
9. **An unheard spot passed again later the same day** (an out-and-back within its 3-hour window): (a) said then, as the piece for where
   they are now (recommended: no extra rule; a heard one never repeats). (b) A rule that a spot behind a later item reached on the plan
   never fires: more state, and it drops spots a traveller drives out of the plan's order.
10. **The pieces' cards.** (a) One title, "Prepared by Shiori", so a drive's cards fold into one stack (recommended: a drive leaves no
    pile of cards). (b) Each titled with its item: no folding.
11. **Spots in the calendar export.** (a) Left in, like any timed item (recommended: no reader change). (b) Left out, as pass-by times
    aren't appointments.

The two the user may want to see: 2 (the reading of their pick's words) and 5 (it changes what she does on a drive they didn't ask
about, though it serves their point 2).

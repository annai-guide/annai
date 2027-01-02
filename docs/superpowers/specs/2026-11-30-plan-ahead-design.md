# Plan ahead

A builder's guide to plan ahead, part 1: a piece on a plan item, said as written. Parts 2 to 5 are here only so that part 1
doesn't block them. Places and items in the examples are made up.

A file:line reference is a fact read in the code for this spec on 2026-11-30 ("checked"; the revision of the same day read again every
one it relies on); **(my reading)** marks an inference, and "per the inventory" a fact taken from the inventory and not read again.
"Spec" is docs/superpowers/specs/2026-10-15-annai-design.md; "the draft" and "the inventory" are the design notes of 2026-11-29 the
user answered (kept on the build machine, not in the repo).

Revised 2026-11-30 after its spec check, with the main session's calls (docs/progress/plan-ahead.md) and the three questions of Q-BF
(docs/progress.md, "Waiting for the user"). (All three were answered on 2026-11-30, each with its recommended form: Q-BF 1 by chief's decision C339, Q-BF 2 and 3 by the user's picks.) Each Q-BF item was written in its recommended form and marked "(Q-BF n: pending the user's or
chief's answer; the recommended form is written here)" at every place it touches, so another answer is a small edit. What the revision
decided beyond the user's words and the calls is in "Calls to confirm" at the end.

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
  annai in front, passed pieces waiting in the list; (b) no turn by turn in annai: it hands off to Apple or Google Maps; (c) "No map
  for now (Recommended)"; (d) no road route: spots are places.
- CarPlay: "Yes, that worked": Maps ran on the car's screen while annai stayed in front on the phone.
- Voice and music: "Text, then clips (Recommended)": pieces go through today's voice first; clips made ahead come in part 5; no
  music built in.
- Where the day lives: "One tap away (Recommended)": an Itinerary button in the conversation's top bar; on a prepared day Driving's
  strip becomes the numbered list with each stop's piece.
- A piece due while a Live session is open: "annai, as written (Recommended)": annai says it itself, and Live is told it was said.
- The tap on Shiori: "Tap always talks (Recommended)": a later build, mock-ups first. Not in this spec.
- First build: "Pieces first (Recommended)": part 1, then 2, 3, 4, 5.
- Points 2 and 3: measured after plan ahead is done. So part 1 takes nothing out of what a request carries to save size (the
  narration and the said piece's words stay, the main session's calls); it only adds what her context needs of a prepared day (§9).

## The five parts, in build order

**Part 1, a piece on a plan item, said as written.** In full below.

**Part 2, the moments.** Two plan events annai has no event for today, "an item ended" and "free time before the next one" (checked
gap: the plan's own events are leave, late, off-plan, arrived, coming-up and linger, src/core/live/plan-watches.js:139-187), and skill
text for the user's examples: at the restaurant (its card, what to order), the meal over (what is next, when to leave), setting off
(what is along the way), time to burn. At each moment she speaks first: with a prepared piece if there is one, otherwise, with a
connection, in her own words. Part 1 leaves room for it: a piece rides on the plan watch of its moment and is said by one delivery
rule (below); part 2 adds two moments to the same watches, and if a moment needs words of its own on the item, part 2 adds that
field; nothing part 1 stores changes meaning.

**Part 3, alternatives.** A meal or a stop keeps a few other places (up to five, fewer where fewer are worth going to: part 3's Open
question 1, its recommended form, pending), each with a line on why, and the hours she noted
that evening, with the date (the offline pack holds no hours, ratings or menus: inventory §1.2). One tap swaps one in, so
Undo works (the same tap under the old place swaps back), and the directions, reminders and pieces follow because they are all worked out
from the plan item. Part 1 leaves room: an alternative can carry its own `piece`, which the swap copies onto the item with its place and
title (part 3 writes the item whole, not as a merge patch, which would keep the old place's address: part 3 §3.1); the watches follow
the item as they do any write (checked: live mode reads the plan again on every plan file change, src/core/live/live.js:1211-1213), and an
arrival is spent only for the place it was made at (part 3 §3.3: docs/superpowers/specs/2026-12-01-plan-ahead-3-alternatives-design.md).

**Part 4, Prepare the day, as one job.** A button on the Itinerary: Shiori walks the day, proposes spots, writes the pieces and
alternatives, and the offline pack downloads round the new stops by itself (the pack's stops are the plan items with a place,
src/core/pack/plan.js `planStops`, :100; spots are not among them, §3). It can stop and go on. A turn nobody watches stopped after 50
model calls then (Spec §6.6, per the inventory; taken out by the user's U282, 2026-12-06), so a long day's job needed that sized from a real run. Part 1 leaves room: the job runs
the skill part 1 adds (prepare-a-day), so part 4 adds a button, its progress and its budget, not a second way to write pieces. Part 4's own
spec (2026-12-06-plan-ahead-4-prepare-day-design.md) makes the tap the traveller's own line ("Please prepare Fri, Apr 2 for us."), so the job is
a turn of theirs with no step limit; since U282 no turn has a step limit of annai's, a restart included; its progress is the dock's and it has no budget of its own (the user's U271, Q-CB, 2026-12-06).

**Part 5, her voice made ahead.** Until then a piece goes through today's voice list (Koe's voice with a connection; without one,
the phone's own voice, if it speaks offline, or the card alone). Part 5 keeps a spoken clip per piece, made on Wi-Fi: a saved copy of
how the text sounds. No clip, or the text changed since: today's path. Part 1 leaves room: a piece is said through one call (the
reminder path's `voice.say`, below), and a clip is derived content kept beside its source, named by the hash of the words and the
voice (docs/lessons.md, 2026-10-28), so the plan item needs no clip field and part 5 changes one place. The phone-voice check
(does the phone's own voice lower the traveller's music?) belongs to part 5. Part 5 as built: docs/superpowers/specs/2026-12-07-plan-ahead-5-clips-design.md
(a clip per piece in Speech out's first voice when that is a provider's, kept under the trip's `/offline/voice/`, made by a run of its own while annai is
on screen with the trip open on Wi-Fi or a connection the browser doesn't name; the phone-voice option waits for the check, in its own row).

---

# Part 1: a piece on a plan item, said as written

## 1. What the traveller sees

The evening before, on Wi-Fi, they say "prepare tomorrow". Shiori walks tomorrow's plan, adds three spots along the coast road
(Kestrel Bridge, Gull Point, Hollow Creek viewpoint), and writes a piece for each, and one for lunch at Cliffside Diner. She says
what she prepared in a sentence. The Itinerary, one tap from the conversation's top bar, shows tomorrow as a numbered list: each stop
with its time, the distance from one stop to the next with Directions (spots sit between them with no leg of their own), and under
each one with a piece its first sentence. A tap on a row opens its details: the whole piece, when annai says it, **Say it**, Ask
Shiori about this, and Change it. Tuning is asking her, or Change it.

On the day, the phone is on the dashboard with annai in front and GPS on; Maps runs on the car's screen. Driving's strip is the day's
numbered list, scrolled to where they are, "2 · Kestrel Bridge ≈ 4 km · about 4 min", the first sentence of each piece under it
(Q-BF 1: chief's decision C339, 2026-11-30, the recommended form). About a kilometre before the bridge annai says its
piece, word for word, in Koe's voice (with no connection, in the phone's own voice, or on the card alone), and a "Prepared by Shiori"
card shows it. The conversation keeps it as "Prepared by Shiori for Kestrel Bridge, said aloud: …". Nobody was woken: no model request
was made. A couple of minutes after they stop at Cliffside Diner (the arrival rule: plan-watches.js:46-47, 364-365), annai says its piece.

They lock the phone past Gull Point. Nothing is said. Back on screen inside Hollow Creek's circle, annai says only Hollow Creek's
piece; Gull Point's waits in the Itinerary, marked "Not heard" (Q-BF 2: the user's pick 2026-11-30, "Keep the mark (Recommended)"), and its details say it.

Sound needs a tap in annai after each start of annai (an iPhone's rule): a piece due before that tap shows on its card, silent, and
is not said by itself later (Q-BF 3: the user's pick 2026-11-30, "Accept it (Recommended)"). With voice on, that card has **Say it**, and no
other card has (the user, 2026-12-24, U641: "Yes, only on that card (Recommended)"): one tap lets annai play sound and says the piece (several fold into one card: Show, then Say it).

## 2. The stored field: `piece`

**Format.** One optional field on a plan item (`/trip/plan/<name>.json`): `piece`, a string, the words annai says there, in the
traveller's language, as Shiori wrote them. Example:

```json
{ "id": "kestrel-bridge", "title": "Kestrel Bridge", "kind": "spot", "fixed": false,
  "start": { "at": "2027-04-02T10:20:00+02:00", "tz": "Europe/Oslo" },
  "place": { "name": "Kestrel Bridge", "lat": 12.3456, "lng": 98.7654 },
  "piece": "Coming up is Kestrel Bridge, the long white arch over the gorge. Look left as you cross: …" }
```

- **Schema:** `piece: { type: 'string', pattern: '\\S' }` in `PLAN_ITEM_SCHEMA` (src/plugins/core-schemas/schemas.js:44-58, checked;
  the schema checker takes `pattern`: src/core/schema.js:39, checked): a piece of only spaces is no piece, refused like any bad field,
  and `pieceOf` trims, so the two agree. No maximum length (RULES #11: no cap until a real need; the skill asks for about 60 to 90 words,
  which is 20 to 40 seconds spoken). Every write and patch of a plan item is checked against the schema already (src/core/workspace.js:199, 291, 308-315,
  checked).
- **Why a string, and why on the plan item:** one field, one meaning (LESSONS.md); its moment comes from the item itself (§4), so no
  second field can disagree with it. On the item, everything that already follows the plan follows the pieces too: the reminders'
  watches (worked out from the plan whenever it changes, never stored: plan-watches.js:8-12, checked), the Itinerary, Driving,
  backups, Undo. No second list to keep in step (the draft's reason).
- **Writers:** Shiori only (the main session's call), with `write` (a new item) and `patch` (`{ "piece": "…" }`; `"piece": null`
  removes it: patches are RFC 7396, src/core/patch.js:1-30, checked). The traveller, through Change it (the raw form). Koe sets none: its
  light changes on a plan item allow only start, end, notes and priority (src/core/koe/tools.js:7, 34, checked), and a new flexible item
  it writes, allowed today (tools.js:33, checked), is refused as "a bigger change" when it carries a `piece`: one more test in
  `lightChange` (tools.js:26-37). So is moving an item that has a piece: a patch of its start or end is a bigger change, as the words were
  written for its time, and Kokoro checks them (replanning step 6); its notes and priority stay light (the final review's s4-koe-context 2).
- **Readers (new):** the plan's watches (§4), the Itinerary, an item's details, a booking's details (§7.2), Driving's strip (§7.3),
  Kokoro's now block and Koe's view (§9). One helper in src/core/plan.js answers "what is this item's piece and when is it said" for all
  of them (`pieceOf`, `pieceMoment`, §4): a shared answer goes in the module every reader already imports (docs/lessons.md, 2026-11-17
  "The Plan reads an item's kind by the reminders' table").
- **Old files** have no `piece` and behave exactly as today. No migration, nothing written back.
- **Backups, export and import** carry plan files whole, so the piece goes with them (my reading of §12; the archive validates its
  manifest and events, not plan items: src/core/archive.js:312, 577, checked). What was said goes too: a firing is a `trigger.fired`
  entry in the conversation's log, and live mode reads what has fired from the log (live.js:1264-1268, checked), so a restored trip's
  pieces that were said stay said. An older annai reading a newer trip keeps the field and ignores it (the plan item schema forbids no
  extra field: src/core/schema.js:59 per the inventory), and reads `kind: "spot"` as an ordinary item (§3).

## 3. The kind for a pass-by spot: `spot`

A **spot** is a place passed on the road, not stopped at: a view, a bridge, a story. It is its own plan item with `kind: "spot"`, a
place, and the time Shiori expects to pass it.

- `KINDS` gains `spot: 'spot'` (src/core/plan.js:90-94, checked). A free-text kind that rules read is read through one table of its
  writers' words, and the writers are told the word (docs/lessons.md, 2026-11-17); a format's list of kinds takes a kind in the change
  where a reader learns it (LESSONS.md). `kindOf` (plan.js:103) then returns `'spot'`, and one helper beside it, `isSpot(item)`, is what
  every reader below asks (RULES #10).
- **A spot is no stop.** One rule, read everywhere a stop is meant:
  - **The plan's own reminders leave it alone** (plan-watches.js, the loop at :103-176, checked): no leave, no running late, no
    off-plan, no coming-up and no arrived. It gets only its piece's watch (§4), and only when it has a piece: a spot with no piece fires
    nothing (the spec's recommendation, kept: a half-prepared spot stays quiet rather than waking her; part 2 decides whether a moment
    with no piece wakes her).
  - **No stop before:** `prev` (plan-watches.js:160) is not set from a spot, so the next item's leave reminder, with no position, still
    counts from the last place they stop at, not from a viewpoint passed on the way (counting from the spot would make "Leave soon"
    come late, as the drive from there is shorter).
  - **No leg and no directions:** the Itinerary's legs and Driving's maps card go from stop to stop, past spots (§7.1, §7.3): a link to
    a viewpoint passed on the road would route through it, or off the road to it.
  - **No pack stop:** `planStops` (src/core/pack/plan.js:100-117, checked) leaves spots out, so a prepared day adds no offline-pack
    parts and the pack downloads only what the day's stops already give. Why this and not the other reading of the call ("or the cost
    is said"): each spot kept as a stop would add a 5 km OpenStreetMap part (unless within 1 km of another stop's: pack/plan.js:130,
    checked), at 35 to 54 s each to download (pack/plan.js:22-23, checked), and split the legs into more stretch parts, so a day with 15
    spots would add about 9 to 14 minutes of Wi-Fi with annai on screen for the stop parts alone (arithmetic); nobody stops at a spot,
    and its piece is in the plan file, which needs no pack. A spot more than 3 km off the straight line between stops then has no pack
    data around it (pack/plan.js:27, the corridor, checked).
  - **Not "next" in two lists:** linger's "Next on the plan" (plan-watches.js:184, 402-410, checked) and Driving's "Where are you?"
    (src/ui/screens/drive.js:32-43, checked: the first 8 plan places) leave spots out (the main session's call).
  - **Not in the calendar export** (`planToIcs`, src/core/ics.js:201-225, checked), and not counted as an item with no time in its toast
    (the main session's call: a spot's time is a guess of when the car passes, not an appointment).
- **A spot is still a plan place for linger** (plan-watches.js:161, 179-187, checked): stopping at a viewpoint the plan names is not
  "somewhere that isn't on the plan".
- **A passed spot stops being "next".** Today a row is "next" until its end, or 30 minutes after its start (`over`,
  src/core/now.js:15-22, checked), and Driving's strip, the conversation's Next line and home's trip card read that (`upcoming`,
  now.js:24-29; `routeStrip`, :39-47; talk.js:722; trips.js:224, checked). A spot is over as any item
  is (its end, or 30 minutes after its start): its time is a guess from straight lines, so a few minutes early or late is the usual case, and a
  spot over at its start was drawn behind, dropped from the Next line and marked "Not heard" while still ahead (the final review's F2). Once its
  `near` fired it is over at once. Which spots fired, the screens learn from live mode (`Live.passed(trip)`: the play's spots whose `near` is in
  its fired state, which it recalls from the log, live.js:1264-1268); `over`, `upcoming` and `routeStrip` take that set in an options object,
  `{ passed }`, and every screen that shows them passes it (Driving's strip, the conversation's Next line, home's card and the Itinerary); a
  reader that passes none goes by the time alone. All four wait for live mode's first read (`tripsRead`, which settles once its start has
  loaded the plan and recalled the log, or has failed trying: then `passed()` may lack spots until the next read) before their first read of
  `passed()`, so a spot passed before a restart is not "Next" after it (start is not awaited at boot); each waits for its whole first draw
  (the Itinerary reads its pieces last). After that, home's card, the Next line and the Itinerary draw again when live mode tells of an urgent
  reminder, and a tell made while one of them is being drawn is not missed (the Itinerary listens before its last read and reads again if one
  came; home listens from the start of its draw and draws once more when the screen is on the page); Driving draws again on live mode's
  changes (a fix, the activity, the switch), which are what it listens to.
- **On the screens** a spot is an ordinary row ○ (flexible); its details name its kind "Along the way" (`BOOKING_KINDS`,
  src/ui/format.js:124-127, checked, as `meal` has a word).
- **In her context** a spot's row says it is one (§9).
- **The trip's recap** counts a spot whose `near` fired as visited (src/core/after/journey.js:146, checked: today only `arrived`
  counts, so every spot would read "visited: no" to the recap's model). Replay's stamps don't change: only arrivals earn one
  (src/core/after/stamps.js:17-19, checked), and `near` is not an arrival.
- **Readers that don't change:** the Plan's rows and sets (`planRows`: a spot is in neither `THINGS` nor `CARRIERS`, plan.js:111-121,
  checked).

## 4. When a piece is said

`pieceMoment(item)` in src/core/plan.js, one answer for the watches and the screens:

| The item | Its piece is said | Event |
|---|---|---|
| `kind: "spot"` with a place | on coming within `SPOT_M` (1000 m) of it | `near` (new) |
| any other item with a place | on arriving, by the plan's existing arrival rule (within 300 m, an airport 2 km; stopped there 2 min, or inside 5 min) | `arrived` (existing) |
| an item with no place | at its start (a fixed one keeps its "In 15 min" line too: below) | `start` (new) |
| no valid start, or `kind: "all-day"` | never by itself: it waits in the list | none |

Only timed items have plan watches at all (plan-watches.js:79-84, checked: untimed and all-day items are filtered out), so a piece
needs its item's start. A piece is said once: these watches are spent once fired, and moving the item in time keeps them spent
(`forAt` binds only leave, late and coming-up to a time: live.js:1883-1886, checked). Moving it to another place keeps a spot's and a
time piece's spent, but since part 3 (2026-12-01) not an arrival's: an arrival is spent only for the place it was made at, so moving a
stop's place, or renaming it, says its piece again on arriving there (part 3 §3.3; it reverses what this sentence said before). An item that
gains or loses a place, or a spot that becomes a stop or a stop a spot (a place with no lat and lng counts as none), has another watch id
(`plan:<item>:arrived`, `:near` or `:start`) and its piece is said once more.

**`arrived` carries the piece of a stop.** An item with a place and a piece keeps its `arrived` watch; its fallback becomes the piece
and it is marked `prepared` (§5). So the arrival still does everything it does today (running late and off-plan stop at it:
plan-watches.js:374, 389 `m.fired(…arrived)`; a catch-up drops the item's leave line when it fires: live.js:1153-1158; it still earns a
stamp), but it wakes nobody: the piece is what she prepared to say there. Today an arrival's offline words are "place: title. notes"
(plan-watches.js:154, checked); with a piece they are the piece, then the item's notes as the arrival said them (no place or title before
them): a booking code or where to park reached the traveller at arrival before, and a piece takes none of it away (the main session's call,
on the review's s1-watches 3). The card shows the same, and the prepare-a-day skill says the notes follow her piece, so she doesn't repeat them.

**`near`, a spot's circle: a flag on arrived's inside test.** arrived's first half, "the traveller is inside the place now"
(plan-watches.js:355-357, checked: a fix of now, not a catch-up's first look, `now(m)`, :289; inside the arrival window, :356; accurate
enough and within the radius, :357), becomes one function both events call, so there is one check path (the main session's call). `near`
fires on that test alone, with the spot's radius `SPOT_M` and its own accuracy gate `NEAR_FIX_M` (200 m) in place of arrived's
`max(radius, 200)`, which for a 1 km circle would let a fix 1 km off fire it (the main session's call). It needs no crossing: being inside
now is "the piece for where they are now", so annai opened inside a circle says it, and a spot passed while annai was away, now behind
them, never fires. Its event stays `near`, not `arrived`, so it earns no stamp and stops nothing (stamps.js:17-19; plan-watches.js:374,
389). `NEXT.near` is none: it fires on a fix, and while live the clock looks at least once a minute (live.js:1832, `RECHECK_MS`).

**`start`, a time.** Fires from the item's start until `WINDOW_MIN` after it, and returns `at: w.at` as coming-up does
(plan-watches.js:352, checked), so a catch-up can tell it is late (live.js:1621, checked: `late` is set only for a firing with `at`).
`NEXT.start` is its start. With no place it needs no GPS: plan watches are looked at with GPS on or off (live.js:1611-1615, checked).
**A fixed item with no place keeps its "In 15 min" line** (the main session reversed its first call, on the final review's F1): with a
piece, its `start` watch comes beside its coming-up ("In 15 min: …"), so there is the line 15 minutes before and the piece at the start;
a flight's leave reminder stays too. The coming-up line is the one that reaches the traveller with the phone locked (the push relay copies
it, live.js:607-618, checked; a piece is said on screen only), and taking it away from the items that can't be moved was the worse trade.
Why not the piece on coming-up's moment instead: its copy goes to the relay, which would then carry Shiori's words, and the skill would need
a second rule for when such a piece is said.

**`SPOT_M` = 1000 m.** No source gives how far ahead a drive-by guide should speak (Shaka publishes no distances; its users complain of
cues "right on top of the stop": inventory §4). The number: at 80 km/h (`HIGHWAY_KMH`, src/core/live/geo.js:58, checked, the user's pick
2026-11-16 "Faster on long drives"), 1 km is 45 s of road; a piece started there and spoken in 20 to 40 s, plus a few seconds for a fix
and a voice to start, ends near the spot; and it still reaches a spot up to about 1 km off the road. At 50 km/h it is 72 s ahead. The
skill's piece length and spacing rest on this number (§8.2), so all three are **measured on one real drive before they are relied on**
(the trace's fixes against when each piece was said and when the spot was nearest), then set from that (the main session's call).

**Window and late reuse existing numbers:** the arrival window (`WINDOW_MIN`, 180 min, plan-watches.js:49) for when a place on the plan
counts, and the catch-up's lateness (`LATE_MS`, 2 min, live.js:71) for when a time piece is late (§6). One rule each, nothing new.

## 5. Said as written

**The rule:** a firing that carries a piece is said by annai itself, exactly as written, the same way online and offline, and wakes
nobody: no model request, no voice request beyond the speech-out list's, no wake held for when the connection comes back.

**The path is the one that says reminders offline today.** Offline, `#deliver` calls `agent.remind(fallbacks, scope)` and holds the
wake text for later (live.js:1717-1721, checked); online it wakes the model with the fallbacks as a backup (live.js:1724, checked). For a
prepared firing, `#deliver` takes the offline branch's `remind` online too, and never the wake or `#held`:

- `planWatches` gives the watch that carries a piece (arrived, near, start) `fallback: <the piece>` (an arrival's: the piece, then the
  item's notes as the arrival said them, §4) and `prepared: { path, title }`, and no `say` (a `say` would make annai's own words from the plan's data instead: `plainReminder`,
  plan-watches.js:265, checked). **One form of the path** (the main session's call): `/trip/plan/kestrel-bridge.json`, the form her tools
  take and her line shows; a screen matches it to a row as `'/trip' + r.path`. `title` is the item's title as it stands.
- `#made` logs it as today, with `prepared: true` in the `trigger.fired` data (live.js:1659-1664).
- `#deliver` splits each conversation's firings: prepared ones go to `agent.remind(list, scope, { aloud: true })` (both branches,
  the open conversation and another one, online or offline); the rest go on as today, and the wake's reasons and titles leave the
  prepared ones out. A conversation left with no other firing and no opened notification gets no wake at all, a catch-up's too (today
  `#endCatchUp` delivers whenever anything fired: live.js:1159).
- The reminder carries `{ watch, text, prepared }`: `reminderData` keeps `prepared` (src/core/agent/loop.js:273-276, checked); the
  `Reminder` type gains it (loop.js:48).
- **`planned()` is false for it** (a fix: today `planned` is true for any watch id starting `plan:`, plan-watches.js:257, checked, and
  these watches are `plan:<item>:arrived|near|start`): `planned(r)` returns false when `r.prepared` is set. Then the card, the voice, Say it and the
  screens that show the piece (the Itinerary, an item's and a booking's details, Driving's strip) read it as a model's words, plain
  (`plainWords`: a link by its name, no marks); the conversation's line draws it as her words, as every line of hers, links and emphasis
  drawn, and marks its language by her words' (`wordsOf`: the language she answers in), not `lang="en"` (talk.js:206-210, checked: a planned
  reminder is marked English). `planned` is the one test for
  the card, the voice, the notification, the wake line and the conversation's line (plan-watches.js:251-256). Its three callers that pass
  only a watch id (live.js:889, 1388, 1707, checked) sit where a prepared piece goes as any plan watch should: 889 reads the push relay's
  news (a piece never goes to the relay), 1388 names a plan watch whose check threw by its item's title, 1707 builds the wake's titles
  (a piece is never in a wake).
- `Agent.remind` (loop.js:2165-2181, checked) titles its card "Prepared by Shiori" for a prepared reminder (one title for every piece, so
  a drive's cards fold into one stack, Spec §16.1), says the words aloud with voice on, and writes the `reminder` entry with `prepared`.
  It opens no microphone (it calls `voice.say`, which says and doesn't listen: my reading of loop.js:2177 and voice.js:439-443).
- **A piece is said only when sound may play** (Q-BF 2 and 3: the user's picks 2026-11-30, "Keep the mark (Recommended)" and "Accept it (Recommended)"): for a prepared reminder `Agent.remind` says it aloud only when `voice.unlocked` (a tap in annai since it started, and sound not
  stopped since: src/core/voice/voice.js:108-114, 368-385, checked); otherwise the card shows, silent, and the entry has no `aloud`. Today
  such a reminder's entry is written `aloud: true` while the speaker fails it with "blocked" (loop.js:2167, 2177; speaker.js:389-391,
  checked), so the record would say it was heard. With this, the entry's `aloud` is the record Q-BF 2's mark reads (§7.1), and her line
  says "Shown by annai itself" (§5, below), not "said aloud". The entry's `aloud` is that, written as annai starts to say it: what a voice then
  does with the text is not known. A wait for a voice to begin (`Utterance.started`, the final review's F4) was tried and taken out again in fix
  round 2: it settled before the phone's own voice was asked, and the API voices sit before it, so on the phone it almost never changed the
  record, while it held the engine's queue up to 10 s for each stalled voice. What stays recorded `aloud` while not heard (Q-BH 3, chief's decision
  C338: accept it, written as a known limitation with the merge): no voice in the list can speak (offline with only API voices in it), the phone's own voice refusing or
  taking the text and giving no sound (unverified offline on an iPhone), a voice that dies in the middle of a piece, sound stopped by the
  phone after the tap, the silent switch with Keep my music playing on, and one the user stops.
- `Halves.remind` (src/core/agent/halves.js:1338-1346, checked) today drops the options when it hands to Kokoro's `remind`; it passes them
  through for prepared reminders, cuts Live's sounding turn first and tells an open Live session at once or never (§6.2), and **leaves prepared reminders out of
  the "Reminders for the user, from another of their conversations" line it sends a voiced Live session** (halves.js:1340-1343, checked:
  it leaves out only reminders with both `cue` and `plan`, and a prepared one has no `plan`, so Live would say the piece a second time):
  its told turn (§6.2) takes that line's place, so a piece is said once (the main session's call).

**Several in one look** are said in the plan's order (the watches' order: plan-watches.js sorts items by time, :84), each queued
behind the last by the speaker.

**How Shiori learns it was said:** at her next wake, from the `reminder` entry, as she learns of a reminder said offline today
(src/core/agent/transcript.js:402-409, checked). The line keeps the piece's words, as an offline reminder's does today (the main session's
call: the user's "measure after the plan ahead is done"); only its reason changes, from "since you couldn't be reached" to the piece's:

`[annai] Shown and said aloud by annai itself, since it is the piece you wrote ahead for "Kestrel Bridge" (/trip/plan/kestrel-bridge.json): "Coming up is Kestrel Bridge, …" The user has it; there is nothing more to tell them about it.`

("Shown by annai itself" without `aloud`; the last sentence is the one the `waiting` reason already adds, transcript.js:407.) Koe, on a
chat model, reads the same entry: Kokoro's entries reach Koe's transcript through `koe.observe` (halves.js:299-303, checked). Kokoro's
3-minute review counts Koe's own lines (halves.js:1430-1433, checked), so a piece said by annai doesn't start one (my reading; a test
pins it, §12).

**What a prepared reminder never does:** it is never owed (no wake record carries it, so nothing at the next open shows it again:
transcript.js `#owing`, :437-448, settles and adds nothing for a `reminder` entry), never goes to the push relay (the relay mirrors
time watches and the plan's leave and coming-up only: live.js:607-618, checked), and never counts against wakes per hour or quiet hours
(nothing wakes). Quiet hours don't hold it, as they don't hold a reminder annai says itself (Spec §11.3).

**The Trace** shows the firing's line with "as written" (src/ui/screens/trace.js:252) and the reminder's as today (:253).

## 6. Where the traveller is, and who else is talking

### 6.1 Only with annai in front; coming back

- **Out of view nothing is said.** Off screen live mode stops its GPS and its clock (live.js:1066-1073, checked), but a look can
  still run hidden (a plan file read again: live.js:1187-1189 → `#reread` → `#check`, :1197; `#check` has no visibility test,
  :1417-1418), and a catch-up the page leaves before its fix ends and delivers then (live.js:1074). A piece made there would be spent
  where nobody heard it. So a prepared firing is made only with the page in view (`this.shown`, live.js:103):
  - `#look` passes over prepared watches while hidden (the plan loop, live.js:1611-1615);
  - `#endCatchUp` (live.js:1146-1160) drops the prepared firings it collected, before `#made` (:1152), when the page is out of view, so
    they stay unmade and the next look finds them again (a catch-up only collects until it ends: Spec §11.4); the items it found reached are
    those of everything it collected, not only of what it made, so an arrival left unmade still drops its item's "Leave soon". The reason is read in
    `#endCatchUp` as `!this.shown`, with no parameter at its five callers (:1062, 1074, 1126, 1138, 1142, checked): the page-away caller
    sets `this.shown = false` before it calls (:1068, 1074), the first fix and the timer come only with the page in view (GPS and the
    timers stop off screen, :1072-1073), and the fifth (:1142) can end a catch-up that began hidden, which must drop them too (the
    revision's form of the call's "reason passed in": Calls to confirm).
- **Coming back on screen** (the catch-up, live.js:1125-1160, Spec §11.4): only the piece for where they are now is said.
  - A spot: its `near` fires only from a fix of now, never from the catch-up's first look from where they were (§4), so only a spot
    they are inside now speaks; one passed while away never fires.
  - A stop: `arrived` is inferred on coming back only when they are there now (plan-watches.js:368-369), as today.
  - A time piece found due: said when it is under `LATE_MS` late; at `LATE_MS` or more it is made (logged as fired, so it never comes again)
    and not said, in any look, not only a catch-up's (a piece patched onto an item that has begun, a trip opened part-way through the item's first three hours):
    `#firedOf` counts it late, and `#deliver`, where every path passes, leaves it out. The words of a moment ("in ten minutes the sun sets
    behind the point") are wrong said late (the main session's call; the final review's F7; that one under 2 minutes late is still said is the
    spec's, in Calls to confirm).
  - Passed pieces wait in the Itinerary, marked "Not heard" (Q-BF 2: the user's pick 2026-11-30, "Keep the mark (Recommended)"), and an item's details say one (§7).
- **GPS off:** no piece at a place is said (no fix); a time piece still is.

### 6.2 With Live open (Koe · Realtime)

The user's pick: annai says it as written; Live is told it was said.

- **annai says it:** `remind` with `aloud: true` already says a reminder "even with a live session's voice in use, which holds back and
  doesn't listen meanwhile" (loop.js:2160-2164, checked), and a live session lets no turn of its own start or be heard while annai's
  other voice speaks (`#otherVoice`, src/core/koe/live.js:439-442, checked). Nothing stops a turn of hers already sounding (the check's
  finding), so:
- **A piece cuts in on her sound at once** (the main session's call, 2026-11-30, after the revision: no wait). With Live voiced and a turn
  of hers sounding (`#sounding`), Halves
  cuts it as annai's urgent reminder does (`#cutIn`, :1116-1126, checked: her voice stops, the provider is told, a note in flight is passed
  on if heard whole, else shown silently), through one public method of the live session (`giveWay`), in the step annai's voice begins in; the card, the voice and
  the entry go as above. One that only waits to sound is not cut (2027-01-01; until then it was, and a reminder she had ready behind one piece stood on a silent card at
  the next): it waits for annai's voice and is said after it, as at Say it (§7). Why not wait for her turn to end: a wait needs new state in the live session (when her sound is over, a bound, a
  turn that starts during the wait) for an overlap that needs Live open, her talking and a piece due in the same seconds; the cut is a
  path that exists and is tested, and a piece is time-bound, as an urgent reminder is. Her cut line keeps ✂ where it was cut, as after an
  urgent reminder. What she was answering stays answered: a turn of hers waiting behind the one sounding (`#pending`, `#queue`) is written as a
  close writes it (`#cut(true)`), whole and cut, not let go unwritten (the final review's s4-koe-context 1). As a close writes them, that line
  stands above the cut one (its line is written at the cut, the sounding one's as its sound stops); writing it after would mean a write that
  runs later and reads the session's state then, which drew findings in two rounds (the design check of 2026-11-30; a known limitation proposed to chief, not yet approved).
- **Live is told at once, or never** (the design check of 2026-11-30, taken by the main session): once annai has said it, Halves gives the
  session a text turn of its own (`LiveKoe.told`), wrapped as `wake` wraps a line, with no fallbacks, so nothing is owed. It goes in only when
  the session is open and at rest and the user has the floor (one input at a time, §7.1 of the Koe design): nothing of hers going on (`#hers`,
  a session opening or reconnecting included), no answer due (a note in flight's included), the user not speaking nor in the floor a tap gives
  them first (the user's pick, 2026-11-12, "Wait for you, briefly"), and no urgent note that no answer has begun to (it goes first). Fix round 4:
  `#idle`'s other holds (`#closing`, `#rotate`, `#placing`, `#owed.sent`, no session) are not read here: they keep what waits in its order,
  this text waits for nothing, and `#hers` and `#due` stop the rest. None has a failure of a traveller's behind it for this text (a closing or a
  going-away session answers it or doesn't, and a close drops its wait), and with all five out every test of the route passes. The six that stand
  (the session open, `#hers`, the user speaking, an answer due, an urgent note not begun, the tap's floor) each have a test that fails without it. A turn of hers that was cut off doesn't hold it, nor the urgent mark on her
  answer once that answer has begun (a session a trigger or a note opened marks her answer to it so; fix round 3b: without this a piece in
  a drive's common shape, GPS on opening the session and her answer sounding, told nothing and waited for the cut turn): on Gemini, which has no
  message that cancels a reply, this text is what ends the cut turn at the provider (the gemini-live plugin's `text`); waited for, the
  real check measured 32 to 41 s before it went in. Otherwise it is dropped and nothing remembers it: no session is opened for it, nothing
  waits for a free moment, a close hands nothing on, a fresh session never gets it. A notice of something already done has a use only now;
  held, it needed a rule at every door it passed (a second session opened for it, a hand-on, the microphone opened, the quiet spell closing
  the session behind it), the findings of three rounds. It carries the words, so Koe can answer about it at once without reading the file
  mid-conversation:
  `[annai] annai has just said this to the user itself, word for word, written ahead for "Kestrel Bridge": "…". It is said: call
  already_told and say nothing more; if they ask about it, answer.` (`already_told` is the live tool for "nothing to add":
  src/core/koe/instructions.js:22, 54, checked; it answers a text turn, so the session's silence rescue doesn't fire.) Several pieces of
  one look go in as one text turn, a line each, answered by one `already_told` (one input at a time: a second turn would find the first's
  answer due). **Silence is an answer to it:** its wait is marked (`fyi`), so a session that says nothing back within the wait is left
  alone, one Trace line, and what waits goes in, where any other text with no answer has a fresh session get it again and, silent twice,
  Koe · Realtime rest.
- **Its `already_told` never settles a note of Kokoro's** (the main session's call). An `already_told` settles every note in flight as
  the call came (`#tool`'s `flight`). The told text keeps it by its shape, with no flag: it is always a text turn of its own, never shared
  with a note; it goes in only with no note in flight (after the cut, `#cutIn` has settled what was in flight: passed on if heard whole,
  else on a silent card); and while its answer is due nothing else goes in (`#idle`'s `free`), so a note that waits goes in after her
  `already_told`, alone, and is said as the piece ends (the stand-in at Gemini's pace: 0.36 s after the piece; the real check: 3.5 to
  3.6 s after `already_told`, 2 of 2). What neither can stop: a reply of hers all still on its way when the told text goes in, or an
  urgent note between the told text and her `already_told`, can leave a note on a silent card (C213's shape; not lost).
- **A session busy with something else, or none, is not told** (a known limitation proposed to chief, not yet approved): a live session reads the
  conversation only as it opens. A later one has the piece among its last lines (`#recent`, since 2026-12-25). Asked about it in a
  session that was not told, she names another place of the plan first (5 of 6 times, real Gemini 3.8 Live, 2026-12-25) or asks Kokoro
  (`tell_kokoro`), whose transcript has the entry: the right answer comes a few seconds later, with his note.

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
| Sound not unlocked: no tap in annai since it started, or iOS stopped its sound | the card alone, silent, with Say it (with voice on; the user, 2026-12-24), and not said by itself later; the entry has no `aloud`, and Say it changes nothing in it (§5; Q-BF 3: the user's pick 2026-11-30, "Accept it (Recommended)") |
| No voice that can speak (none set, all failing) | the card and the line; the entry says `aloud` (§5) |
| No connection | the same as online: that is the rule |

## 7. On the screens

### 7.1 The Itinerary (src/ui/screens/plan.js)

- **Numbered on a prepared day.** A day tab in which any plan item carries a piece numbers its rows that have a place (plan items and
  bookings, never a set's quiet line), spots too, 1 to N in the order drawn. The numbers are worked out once, in core (a
  `stopNumbers(rows)` beside `planDays` in plan.js, :333), and Driving shows the same ones (RULES #10). Other days are drawn as today.
  This is the "numbered list with distances and Open in Maps" of limit (c): the legs show the distance and Directions (ui plan.js:228-238,
  checked) and the details Open in Maps (item.js:53, checked).
- **The legs skip spots** (the main session's call), as Driving's directions do: a spot has no leg to or from it, and the leg before the
  next stop that isn't a spot goes from the last row before it that is neither a spot nor a quiet line (today each leg joins two
  neighbouring rows, ui plan.js:164-169, `legKm`, core plan.js:345, checked). The question "is this row a stop?" is `isSpot`'s (§3).
- **The piece under its row:** the first sentence of its plain words (`pieceWords`), at most about 80 characters (`brief`, now in
  src/ui/format.js and cutting sentences by the chats' rule, so "St. Olaf's" stays whole: the length the conversation already gives "a
  watch's name in a line"), with `dir` and `lang` as her words get. No
  Say it on the row (the main session's call: Say it only in an item's details). The row stays a link to its details (ui plan.js:187).
  Rows of items Shiori changed keep their Undo chips (ui plan.js:191-196): a prepared day may show many, which is today's rule for her
  changes.
- **"Not heard"** (Q-BF 2: the user's pick 2026-11-30, "Keep the mark (Recommended)"): a row whose piece wasn't said
  shows a quiet "Not heard" beside its piece line, so after a stretch with the phone locked the traveller sees which they missed. Read
  from the conversation's record, nothing new stored: the trip conversation's `reminder` entries (the plan's firings are logged and
  reminded in the trip that is playing, live.js:1438, 1646-1664, and `remind` writes its entry there, loop.js:2178, checked), read once
  with `listEvents(trip, { types: ['reminder'] })`, as the Itinerary already reads the log for its Undo chips (`shioriUndos`, ui
  plan.js:44-45; core plan.js:377, checked) and live mode reads `trigger.fired` (live.js:1265, checked). One core helper,
  `heardPieces(entries)` in plan.js, gives the item paths whose entry has `prepared` and `aloud`. A row is marked when it has a piece that annai says by itself (not an
  all-day or untimed item's: `pieceMoment` is null there, and `isOver`, now.js, is false for a row with no moment), it is over (`isOver`, with the
  passed set: §3: by the time as planned, not the piece's own window of 3 hours, so a mark can show on a piece still to come and clears when it is
  said), and its path isn't in that set. The screen reads the time and the passed set each time it draws a day (a tab tapped, drawn at once),
  and the heard set when it opens and each time live mode tells of a reminder (urgent only: a fix's look is calm), which also draws its piece
  lines again in place: the heard set changes at no other time. So a piece passed while away, a time piece made late
  and not said, one shown silently before the first tap (Q-BF 3) and, with voice off, every passed piece are "Not heard" (Calls to
  confirm).

### 7.2 An item's details (src/ui/screens/item.js), and a booking's

A section "What Shiori says here", after Notes: the piece in full (its plain words, §5), then one line, the when and the how joined with " · ":
the when from `pieceMoment` ("When you arrive", "When you come within 1 km" (the Distances setting's unit, `distance()` in format.js), "At
17:10", or "Not said by itself: it has no time"), and the how, "annai says it by itself while it is on screen, with GPS on." (no GPS words for
a time piece; none for an item that has no time), or, once live mode would no longer say it (the item's own watch: past `windowCloses`, for a time piece
2 minutes late, `LATE_MS`; or said already, live mode's `spent`), "annai won't say it by itself any more."; and **Say it**. Ask Shiori
about this and Change it stay as they are (item.js:54-55, checked): tuning is asking her, or Change it.

**Say it** calls `Voice.say` with the piece's plain words (src/core/voice/voice.js:439, checked) without `{ test: true }`, so the speaking bar follows it and a
tap stops it (the Test passes `test`, which the bar doesn't follow: src/ui/screens/voice.js:75, speaker.js:200-224, checked). It says it
with voice on or off (a direct ask), and writes nothing. A failure is told as the Test's is. Its tap unlocks sound as any tap does
(src/app/main.js:171, src/ui/unlock.js, checked). Where a live Koe is talking, her turn gives way first, as to a piece that comes by itself (§6.2), and only then
is the session told of the piece. Where nothing of hers sounds, one that only waits to sound waits for annai's voice too; one already waiting behind what she is
saying is written, not said, as at a piece that comes by itself (Halves `makeWay`, for the silent card's Say it as well; 2026-12-27).

**A booked stop's row opens the booking** (`detailsHref`, format.js:88, checked: a row that stands for a booking opens the booking's
details), whose "On the itinerary" list links each of its plan items and shows its notes under the link (src/ui/screens/booking.js:52-56,
checked). The piece shows there too, in full, under its notes (the main session's call left the choice; this one is a line beside the
notes, where the other, the row opening the item, would make `detailsHref`'s one rule two). Say it stays in the item's details, one tap
on the link.

### 7.3 Driving (src/ui/screens/drive.js)

- **The strip on a prepared day** (Q-BF 1: chief's decision C339, 2026-11-30, the recommended form): the whole day's
  numbered list, the Itinerary's today tab's rows with a place and their numbers from `stopNumbers`, each stop's piece's first sentence
  under it (`brief`, as in §7.1; the whole piece is in the details). Which row is where is now.js's one answer (`dayStrip`): **behind** is the rows that are over (`isOver`, §3: by the planned time, or once a
  spot's circle fired) and a flight, train or ride from its departure (it has left, under way or landed), shown with their number, name and time,
  quieter; **ahead** the stops the strip keeps (`routeStrip` with no limit and the passed set: a place within a day's drive, a flight, train or ride
  not yet left), soonest first, with their distance and time as today ("≈ 4 km · about 4 min", drive.js:84); and a numbered row that is neither (a
  stop farther than a day's drive, an all-day item with a place, what comes after a ride under way) comes after the rows ahead with its time and no
  distance. Rows with the same start time come in the Itinerary's order, by title
  (`upcoming` breaks the tie as `planDays` does), so the strip, Directions and the numbers agree. The "You" row (drive.js:81) sits before the
  first stop ahead, and the strip opens scrolled to it. The strip's box keeps
  about three stops' height and scrolls within itself, so the maps card and the big quick-ask buttons stay on the first screen (today's
  reason for three: now.js `limit = 3`). No Say it and no tappable names on the strip (the main session's call: a screen used while
  moving). On a day that isn't prepared, the strip is as today: the next three stops.
- **Directions skip spots** (the main session's call). The maps card and "How long?" (drive.js:25, 86-95, checked: today `stops[0]`)
  take `nextStop(…)`, a new helper in now.js: the first of `routeStrip(rows, here, now, activity, Infinity)` that isn't a spot (a passed spot changes nothing: it is never the answer),
  so it is found past the strip's own length (the check's finding: three spots ahead left no stop for directions). Since 2026-12-24 the name in what "How long?" sends is
  quoted (`How long until we reach "…"?`, or "our next stop" with none): what a tap sends is the traveller's own line, and the name is the plan's, a calendar's or a file's.
- **"Where are you?"** lists no spots (§3).
- **The latest card** shows a said piece as its conversation line, since Driving draws `reminder` entries already (drive.js:17).

### 7.4 The conversation

- **An Itinerary button in the top bar,** always, in every trip's conversation (`me`'s has none): `talk-head` (talk.js:683-686,
  checked) gains it between the name and ⋯, opening `#/trip/<id>/plan`, the sheet the Next line opens (talk.js:717-737; timeline home
  design, "The conversation"). The Next line stays.
- **The Next line** (`nextLine`, talk.js:717-737) passes the passed set (§3), and draws again when live mode tells of a reminder
  (`ctx.live.onReminders`, as the Itinerary's Driving link listens: ui plan.js:68, checked), so a spot drops from it once its piece is
  said; its own timer stays for the rest.
- **A said piece's line:** its words drawn as her cards' are (`reminderParts` and `reminderWords`, talk.js:193-210: her links and
  emphasis drawn, as every line of hers; Driving's latest card draws it so), with a label of its own under them, "Prepared by Shiori for
  Kestrel Bridge · said aloud" ("· shown" when shown only), as every reminder line there is labelled ("annai · said aloud"); the builder's
  Call 1, agreed on the final review. `reminderParts` carries the same words as "Prepared by Shiori for Kestrel Bridge, said aloud: …" where
  the announcer and Driving's latest card read them.
- **Its card:** "Prepared by Shiori", the piece as plain words (§5).

## 8. How Shiori writes pieces

### 8.1 No new tool

She writes a spot with `write` and a piece with `patch`, the paths every plan item takes: checked by the schema, kept in the file's
history, undone from the Itinerary's chips. A dedicated tool would be a second way to write the same field.

**Her instructions** (src/core/agent/instructions.js, `CORE`), one line after the plan item's kind line (:31-32, checked) (one restart of
every provider's cache at the release: the file's own warning, instructions.js:1-4):

`- A plan item may carry "piece": words you wrote ahead that annai says there by itself, word for word, with no model: on arriving at a stop; for kind "spot" (a place passed on the road), on coming within about 1 km of it; at its start when it has no place. You aren't woken for it. The prepare-a-day skill says how to write them.`

### 8.2 The new skill: skills/prepare-a-day/SKILL.md

Its name is the role ("prepare tomorrow"). `BUILT_IN` gains it (src/plugins/skills/index.js:10, checked), with the manifest's
description. Proposed text, to be checked on a real model before merge (§12.3):

```markdown
---
name: prepare-a-day
description: "When the user asks you to prepare a day or a drive ahead (\"prepare tomorrow\"): spots along the way, and the words annai says at each stop and spot by itself, with no model and no connection."
---
# Preparing a day

A plan item can carry a piece: words you write now that annai says by itself on the day, word for word, with no model and no connection. annai says an item's piece:
- on arriving, for a stop (an item with a place that isn't a spot);
- on coming within about 1 km of it, for a spot: kind "spot", a place passed on the road, not stopped at;
- at its start, for an item with no place.
It says them only while annai is on screen, with GPS on for those at a place. A piece passed while annai was away is not said later. A piece is said once: writing it again after it was said does not say it again, but giving its item a place, taking its place away, or turning a spot into a stop or a stop into a spot says it once more. An item with no start time, or all day, never says its piece by itself: write none there. With voice off, or before the user's first tap in annai, a piece shows on its card and is not said. The Itinerary shows the first sentence of each piece, and the item's details all of it, with Say it. You are not woken for a piece; the conversation shows you what annai said.

## When
When the user asks, before the day or the drive, while there is a connection: the evening before, or days ahead. For several days, one day after another.

## Walking the day
Preparing a day means writing plan items and pieces; talking about the day is not preparing it.
1. `list` /trip/plan/ and read the day's plan items in time order, their file names too.
2. For each drive between two stops, look along the way: nearby at points every 10 to 20 km on the line between them (sights; food when a meal falls on the drive), guide for the area, web_search for what you need to be sure of. Keep the few things worth a word: a view, a story, a stop that fits. Fewer and good beats many.
3. Before you write, check what you kept: two spots within 2 km of each other, or one within 1 km of a stop, become one piece on the stop or the first spot (closer, their pieces run into each other). Somewhere they will stop and spend time is an ordinary item, not a spot. Write each spot left as its own plan item, one per file: `/trip/plan/<short-name>.json`, a name like the other items' (never its time). Kind "spot", fixed false, its place with lat and lng, and the time you expect to pass it as its start, so the day stays in order.
4. Write a piece on each spot, and on each stop where something is worth saying on arriving: what to look at, what to order, how long to allow, what comes next and when to leave. annai says the item's notes after its piece on arriving, so don't repeat them (a booking code, where to park).
5. An item already there gets one `patch`, never a `write` or an `edit`: patch({ path: "/trip/plan/<item>.json", changes: { piece: "…" } }); piece: null takes one off.

## Writing a piece
- In the user's language (the Languages section), as you would say it aloud: plain sentences, no lists, links or marks.
- Four or five sentences, about 60 to 90 words (Japanese about 150 to 250 characters, five or six sentences): two or three sentences is too short, and so is a Japanese piece under 150 characters. A spot's piece starts about 1 km before it: it says where to look first (which side, ahead, what it looks like), then what it is, then the story; its first sentence says where to look, in every language.
- It is said with nothing checked on the day: no word true only on the day you write it ("now", "currently", "still", "open today", or the same in the user's language). No opening hours or prices: they change before the day. No questions and no promises: nothing that needs an answer.
- Each piece stands alone: it may be heard alone, or read later in the list.
- Don't invent facts: only what you found or are sure of.

## After
Tell the user in a sentence or two what you wrote: name each spot you added, and say where to read the pieces, the Itinerary by the name the app shows in their language (Japanese 旅程, Chinese 行程) and each item's details. If you wrote nothing, say so. When the plan changes later, patch a piece that no longer fits (a time it names, what comes next), or take it off.
```

The numbers in it: 1 km is `SPOT_M` (a test pins the two together, as builtin-skills.test.js:25-28 pins plan-a-trip's kind line); a
piece's length is asked in words and characters because a model writes to those, not to seconds (the real check, 2026-11-30: with "20 to
40 seconds spoken", 3 of 36 pieces of a Flash-class model and 0 of 31 of a small one were in range, 50 to 100 words or 120 to 250 Japanese
characters, the English ones writing 17 to 54 words; the second real check, 2026-11-30, the reworded skill on the same model: English 17 of 17 in range,
Japanese 88 to 145 characters, median 116, 0 of 15 in 150 to 250, in 3 or 4 sentences of about 30 characters, where the Opus-class model and the local
model wrote 158 to 242 characters, 15 of 15 in range: so "four or five sentences" was met in sentences and missed in characters, and Japanese has a
sentence count of its own, five or six, and a floor, under 150 characters is too short; a third real check says whether that reaches the Flash-class
model): 60 to 90
words is 20 to 40 s at about 150 words a minute, and 150 to 250 Japanese characters the same span at about 6 a second (my estimates of
speech, not measured on the phone's voices); 2 km apart and 1 km from a stop rest on `SPOT_M` (§4, §10), and the skill gives them as a
check she makes before writing, since models that wrote 4 to 6 spots in 46 km broke them in 3 of 6 runs; all are measured on one real drive
before they are relied on; the Itinerary's name is the app's own word in each language (a test pins Japanese 旅程 and Chinese 行程 to the
words' files); 10 to 20 km is the driving companion's narration spacing (skills/driving-companion/SKILL.md, its line 14). "Before the day or the drive
… days ahead" is the user's "before hand" (the main session's call; the first text said "the day before. One day at a time").

### 8.3 One skill changes

- **skills/replanning/SKILL.md**, a step 6: `- A moved or swapped item's piece may no longer fit (a time it names, what comes next):
  patch it, or take it off with piece: null.` (The draft: online, she "rewrites the pieces that no longer fit".)

The driving companion stays as it is on a prepared day (the main session's call: its moved watches are "what's along the way", the
user's point 6, and the user asked to measure request sizes after plan ahead is done). On a prepared day she may narrate between the
pieces; how much that costs is part of the measurement.

## 9. Her context on a prepared day

The user, 2026-11-30: "I expect the context for llm also probably need some change now that plan ahead is one of the core features."
What a request carries of a prepared day:

- **Which items are spots,** in both halves' views (the main session's call), so neither reads a spot as a stop:
  - Kokoro's now block, "next in the plan" (the next 5 items, src/core/agent/context.js:177-186, 228, checked);
  - Koe's `<today>` view (src/core/koe/context.js:31-73, its row :46 and header :63, checked).
  Both write an item's constraint with `fixedWords` (plan.js:46, checked; context.js:183, koe/context.js:46); it gains the item's kind,
  and a spot's constraint reads `spot, passed on the road`. One helper, so both halves read the same words (RULES #10), and the trip's
  recap, which writes its plan's constraint with it too (src/core/after/recap.js:126, checked), says the same.
- **Which coming items speak for themselves:** "next in the plan" gains a `piece` column, `yes` for an item with one, so Kokoro knows where
  the words are (`read` the item). A few bytes a request. Koe reads the same rows since 2026-12-24, the column too (it had a view of its own, without it).
- **The words of each said piece,** in the conversation's line (§5), as an offline reminder's are today (the main session's call). Live
  Koe gets them in its told turn (§6.2).
- **Not carried:** unsaid pieces and other days' pieces, only in the plan files (the snapshot carries no plan: context.js:39-74, checked).
  Koe's view keeps its 2000-character cap (`VIEW_MAX`, koe/context.js:7, cutting rows from the end, :71), so a day with many spots pushes
  tomorrow's rows out sooner (my reading); left as is until the measurement the user asked for.
- **Requests not made at all:** no wake per spot or stop with a piece (§5). How much plan ahead saves, and costs (her narration on, the
  words kept), is measured after it is done, as the user asked.

## 10. Numbers and their reasons

| Number | Value | Reason | Revisit |
|---|---|---|---|
| `SPOT_M` | 1000 m | 45 s of road at 80 km/h (`HIGHWAY_KMH`, geo.js:58, the user's pick 2026-11-16): a piece and a fix and a voice's start end near the spot; reaches a spot about 1 km off the road. No published distance exists (inventory §4) | measured on one real drive before it is relied on |
| a piece's length | 20 to 40 s spoken, asked as about 60 to 90 words, four or five sentences (Japanese about 150 to 250 characters, five or six sentences, under 150 too short) (skill) | rests on `SPOT_M`: started 45 s ahead at 80 km/h, it ends near the spot; words, because a model writes to words (§8.2); Japanese's floor and sentence count, because the second real check had a Flash-class model write 88 to 145 characters in 3 or 4 sentences, 0 of 15 in range (§8.2) | the same drive, and the third real check for the Japanese floor |
| spots apart | 2 km, and 1 km from a stop (skill) | rests on `SPOT_M`: a circle plus a 40 s piece at 80 km/h (890 m), rounded up | the same drive |
| `NEAR_FIX_M` | 200 m | the floor of arrived's accuracy gate (plan-watches.js:357), the accuracy the plan's arrival already takes; a fix 200 m off moves a piece about 9 s at 80 km/h | the same drive |
| a spot's window | `WINDOW_MIN`, 180 min either side of its start (or to its end) | the plan's arrival window (plan-watches.js:49), one rule for when a place on the plan counts | the real drive |
| a time piece's window | its start to `WINDOW_MIN` after | the same window; an old trip's pieces never fire at a restart | with part 2 |
| late, not said | `LATE_MS`, 2 min | the catch-up's own "late by" (live.js:71) | the real drive |
| a spot is "next" | until its start, or until its `near` fired | a spot has no stay (an item with no end is next until 30 min after its start: now.js:15-22) | the real drive |
| Driving's strip on a prepared day | the whole day, in a box about three stops high (Q-BF 1: chief's decision C339, 2026-11-30, the recommended form) | three: the maps card and quick-ask buttons stay on the first screen (`routeStrip`'s `limit = 3`, now.js:39) | the user's answer |
| a piece's line in a list | first sentence, about 80 characters | `brief` (talk.js:215-219) | — |

## 11. Not in part 1

The moments (part 2), alternatives (part 3), the Prepare the day button and job (part 4), clips (part 5), the tap and the Stop button
(their own build, mock-ups first), any map, any road route or turn by turn, pieces through the push relay (limit (a)), a change to the
driving companion's narration, Say it anywhere but an item's details.

---

# The accepted limits, as known-limitation drafts

For the main session to write into docs/limitations.md with part 1's merge, when the traveller can first meet them (each of the four was asked on its own and accepted; the approved field quotes
the pick as recorded in docs/progress.md, Q-BD, U166; what the spec adds beyond a pick is in Calls to confirm, not in an approved field).
Each also gets a line in the README's Itinerary section (RULES, "Known limitations"). The fifth waits for Q-BF 3.

### A prepared piece is said only while annai is on screen, and one passed while it was away waits in the Itinerary
- **Kind:** known limitation.
- **What the traveller sees:** annai says or shows a piece only while it is on the phone's screen, with GPS on for a piece at a place.
  With another app in front (Maps on the phone) or the phone locked, nothing is said or shown then, and the pieces passed meanwhile are
  not said later: they wait in the Itinerary, where an item's details say one. Navigation goes on the car's screen (CarPlay; Android Auto
  is unverified) with annai in front on the phone, or a passenger holds the phone. Until her voice is made ahead (part 5), a piece due
  with no connection is said in the phone's own voice where it speaks offline, else shown on its card alone.
- **Why:** an iPhone web app gets no position in the background and annai is silent off screen (the entry "With another app in front,
  annai only sends its time reminders, as notifications"); reading out places already behind the traveller is what Shaka Guide's users
  complain of (inventory §4); only a native app could do more.
- **Revisit when:** WebKit gives an installed web app its position in the background, a native shell is built, or a real drive shows
  many pieces missed this way.
- **Approved:** 2026-11-30, the user's pick in the design session (Q-BD, U166), limit (a) accepted as recommended: "pieces, GPS and
  her voice only with annai in front, passed pieces waiting in the list"; for the car's screen, "Yes, that worked" (Maps on the car's
  screen with annai in front on the phone, a CarPlay car); for the voice with no connection, "Text, then clips (Recommended)".

### annai gives no turn by turn: Directions open Apple Maps or Google Maps
- **Kind:** known limitation.
- **What the traveller sees:** no spoken turns and no route in annai. Directions (the Itinerary's legs, Driving's maps card, an item's
  Open in Maps) open Apple Maps or Google Maps to one stop; the Itinerary's legs and Driving's go from stop to stop, past the spots
  between. With no connection, they navigate with the offline maps downloaded in that app, which annai can't download or fill.
- **Why:** turn by turn needs a road graph, a router, spoken turns and re-routing, with annai in front the whole drive, and nothing
  ready-made does it offline in a web app (inventory §3.6); the vision: "annai does not replace navigation".
- **Revisit when:** a maintained router runs in the browser on offline data, or the user asks again.
- **Approved:** 2026-11-30, the user's pick in the design session (Q-BD, U166), limit (b) accepted as recommended: "no turn by turn in
  annai, it hands off to Apple or Google Maps". It answers their "also maybe have turn by turn navigations?" (2026-11-29).

### annai draws no map for now: the day is a numbered list
- **Kind:** known limitation.
- **What the traveller sees:** a prepared day is a numbered list of its stops and spots, with the distance from stop to stop,
  Directions and Open in Maps; no map of the stops or the road.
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
  3 km either side; spots are not pack stops.
- **Why:** a road needs a routing source (an online call at plan time, or a router).
- **Revisit when:** a real drive shows spots missed, or the pack short along the road.
- **Approved:** 2026-11-30, the user's pick in the design session (Q-BD, U166), limit (d) accepted as recommended: "no road route,
  spots are places".

### A piece due before annai may play sound is shown on a silent card and not said later (Q-BF 3: the user's pick 2026-11-30, "Accept it (Recommended)")
(As it was approved. Since 2026-12-24 the card has Say it: docs/limitations.md has the entry as it is now.)
- **Kind:** known limitation.
- **What the traveller sees:** an iPhone lets a web app play sound only after a tap in it, and annai's unlock lasts as long as the
  page: it is needed again after each start of annai, so also after iOS closed the installed app in the background (likely after a long
  lock) or an update restarted it, and after iOS stopped its sound. Unlocking the phone or tapping annai's icon is not a tap in the page.
  Until that tap, a piece shows on its own "Prepared by Shiori" card, silent, and is not said later, as a reminder does today. Any tap in
  annai after it starts, such as dismissing a card, brings sound back for the rest of that start, and the piece stays in the Itinerary
  to read and to hear from its details.
- **Why:** the browser's rule, which no page can lift; saying a missed piece at the next tap would need annai to keep it in memory
  until then, one more part for a case a tap ends.
- **Revisit when:** a real drive shows pieces missed this way.
- **Approved:** 2026-11-30, the user's pick (Q-BF 3, U181): "Accept it (Recommended)" ("Any tap in annai after it starts brings sound back, and the piece stays in the Itinerary to read; revisit if a real drive shows pieces missed this way.").

---

# Every place the change must reach

**Stored data and its readers**
- src/plugins/core-schemas/schemas.js: `piece` (`pattern: '\\S'`) in `PLAN_ITEM_SCHEMA`.
- src/core/plan.js: `spot` in `KINDS`; `isSpot(item)`; `pieceOf(item)` (the trimmed string, or ''), `pieceMoment(item)` (§4),
  `stopNumbers(rows)` (§7.1), `heardPieces(entries)` (§7.1; Q-BF 2: the user's pick 2026-11-30, "Keep the mark (Recommended)"); `fixedWords` takes the kind and says `spot, passed on the road` for a spot (§9).
- src/core/live/plan-watches.js: a spot's watches (none of the plan's reminders; `near` with a piece; no `prev`; still in linger's
  places, out of linger's "Next on the plan"); `arrived` carrying a stop's piece; `start` for a placeless item's piece, returning `at`,
  in place of a fixed one's coming-up; arrived's inside test as one function `near` shares; `prepared: { path, title }` on those watches
  (path as `/trip/plan/…`) and no `say`; `SPOT_M`, `NEAR_FIX_M`; `CHECK`, `NEXT` (`start` only) and `DESCRIBE` entries for `near` and
  `start`; `planned()` false for a prepared reminder.
- src/core/live/live.js: `#look` passes over prepared watches while hidden; `prepared: true` in `trigger.fired` (`#made`); `#deliver`'s
  split (prepared ones to `remind` with `aloud`, out of the wake's reasons and titles, no wake and no `#held` for them); `#endCatchUp`
  drops prepared firings before `#made` when `!this.shown`, makes a late time piece without saying it, and delivers no empty wake;
  `passed()`, the play's spots whose `near` fired.
- src/core/agent/loop.js: `Reminder.prepared`, `reminderData`, `remind`'s card title, and `aloud` for a prepared one only with
  `voice.unlocked` (Q-BF 2 and 3: the user's picks 2026-11-30, "Keep the mark (Recommended)" and "Accept it (Recommended)").
- src/core/agent/halves.js: `remind` passes the options for prepared ones, cuts her sounding turn first with Live voiced (§6.2),
  leaves them out of the "Reminders for the user, from another of their conversations" line, and tells an open session.
- src/core/koe/live.js: one public method that cuts her sounding turn by `#cutIn` (`giveWay`, its waiting turns written: `#cutIn`'s `keep`),
  and one that tells an open session of the pieces at once or never (`told`), whose wait is marked so silence asks nothing (`#silent`) (§6.2).
- src/core/koe/tools.js: `lightChange` refuses a new flexible item that carries a `piece`.
- src/core/agent/transcript.js: the prepared reason in the reminder line (§5), every half.
- src/core/agent/context.js: `nextPlanItems` and `nowBlock`'s `piece` column; the spot's constraint through `fixedWords`.
- src/core/koe/context.js: the spot's constraint through `fixedWords`.
- src/core/agent/instructions.js: the `CORE` line.
- src/core/now.js: `over` of a spot; `upcoming` and `routeStrip` take the passed set; `nextStop` (the next stop that isn't a spot).
- src/core/pack/plan.js: `planStops` leaves spots out.
- src/core/ics.js: `planToIcs` leaves spots out, and doesn't count them as items with no time.
- src/core/after/journey.js: `visited` counts a spot's `near`.

**Skills**
- skills/prepare-a-day/SKILL.md (new); skills/replanning/SKILL.md (§8.3). skills/driving-companion/SKILL.md doesn't change.
- src/plugins/skills/index.js: `BUILT_IN` and the manifest's description; then `npm run stamp` so shell.json lists the new file and the
  service worker keeps it for offline use (checked: shell.json lists each SKILL.md).

**Screens**
- src/ui/screens/plan.js (numbers, the piece line, "Not heard" (Q-BF 2: the user's pick 2026-11-30, "Keep the mark (Recommended)"), legs that skip spots), src/ui/screens/item.js (the section, Say it), src/ui/screens/booking.js (the piece under its item),
  src/ui/screens/drive.js (the prepared day's strip (Q-BF 1: chief's decision C339, 2026-11-30, the recommended form),
  directions by `nextStop`, the passed set, "Where are you?" without spots), src/ui/screens/talk.js (the top bar's Itinerary button; the
  Next line's passed set and redraw on reminders; the prepared line in `reminderParts`; `brief` exported), src/ui/format.js (`spot`'s
  word), src/ui/screens/trace.js ("as written"), src/ui/base.css (the numbers, the piece line, the strip's box, "Not heard").

**Words, in the four languages** (English source; l10n/ja.json, l10n/zh-Hans.json, l10n/zh-Hant.json; the strings check passes): "Prepared
by Shiori"; "Prepared by Shiori for {title}: {words}" and "…, said aloud: {words}"; "Along the way"; "What Shiori says here"; "When you
arrive"; "When you come within {distance}"; "At {time}"; "Not said by itself: it has no time."; "annai says it by itself while it is on
screen, with GPS on." and "…while it is on screen."; "Say it"; "Not heard" (Q-BF 2: the user's pick 2026-11-30, "Keep the mark (Recommended)"); "as written"; the skills plugin's new description. The skill's and the model's lines stay English (Shiori's
instructions are English; her words come in the user's language: docs/lessons.md, 2026-11-14).

**Backups, import, the Trace:** nothing to change beyond the Trace's label (§2); a test pins the round trip (below).

**Docs**
- The main spec: §4.4 (a plan item's `piece`; the kind `spot`), §6.3 (the now block's column; a spot's constraint), §7.2 (Koe's light
  changes take no `piece`), §8 (the calendar export leaves spots out), §10.4 (a piece cuts in on Live's sound, as an urgent reminder does), §11.3
  (plan items' watches: spots, pieces, said as written; a fixed placeless item's piece in place of its coming-up), §11.4 (the catch-up and
  pieces), §11.5 (the offline pack's stops leave spots out), §13 (the recap counts a passed spot), §16.2 (the Itinerary's numbers,
  pieces, legs and "Not heard", item and booking details, Driving's strip and directions, the conversation's top bar and Next line), §19
  (the built-in skills).
- docs/superpowers/specs/2026-11-04-timeline-home-design.md, "The conversation": the header's Itinerary button.
- README, "Itinerary and bookings": a prepared day, and one line for each accepted limit (and the fifth once Q-BF 3 is answered).
- docs/limitations.md: the four entries above, and the fifth on Q-BF 3's answer (the main session). docs/progress.md: part 1's row
  (the main session).
- A lessons entry (2026-11-30, the final review's F6): whose words a record carries was read from its id's prefix (`planned()` on a `plan:` watch
  id); a second kind of words under the prefix needed a field of its own (`prepared`). The module APIs that changed are in its "Changed".

---

# 12. Tests

## 12.1 Unit (test/unit)

- **live-plan-watches.test.js:** a spot with a piece has only `near` (no leave, late, off-plan, coming-up or arrived); a spot with no
  piece has none; a fixed item after a spot counts its leave from the stop before the spot; a spot's place is in linger's places and
  not in its "Next on the plan"; an item with a place and a piece has `arrived` whose fallback is the piece, with `prepared` (path
  `/trip/plan/…`) and no `say`; a placeless one has `start`, which returns `at`; a fixed placeless one with a piece has `start` and no
  coming-up, a flight's keeps its leave; untimed and all-day ones have none; `near` fires inside 1 km with a fix of now in the window, not
  on a catch-up's first look, not with a fix less accurate than 200 m (a 900 m fix inside the circle doesn't), not outside the window,
  and once; `start` fires from its start to `WINDOW_MIN` after; `planned()` is false for a prepared reminder and true for the plan's
  others.
- **plan.test.js:** `KINDS` has `spot`; `isSpot`; `pieceOf` (a piece of spaces is none), `pieceMoment` for each row of §4's table;
  `stopNumbers` numbers only prepared days; `heardPieces` (Q-BF 2: the user's pick 2026-11-30, "Keep the mark (Recommended)") takes entries with `prepared` and `aloud` only; `fixedWords` names a spot.
- **live engine** (the kit in test/unit/live-kit.js): online, a piece calls `remind` with `aloud: true` and makes no wake and no model
  call; offline the same, and the connection coming back wakes nobody for it; a look while hidden doesn't make it; a catch-up the page
  leaves before its fix, and one that ends with the page hidden (the fifth caller), leave it unmade, found again at the next look, while
  a catch-up ended by its first fix or its timer makes and says it; a catch-up inside a spot says it, a spot passed while away never fires
  (also after coming back), a time piece 2 min late or more is logged and not said, one under is said; a catch-up that made only pieces
  delivers no wake; the next item's arrival still stops its running late; `passed()` holds a spot once its `near` fired.
- **agent and halves:** a prepared reminder's card title, plain words (marks gone, a link by its name), entry data with `prepared`; with
  sound not unlocked a silent card and no `aloud` (Q-BF 3: the user's pick 2026-11-30, "Accept it (Recommended)");
  Halves passes `aloud`; with a live session open and her turn sounding, it cuts her turn at once, annai's voice says it, the session gets
  the told turn with no fallbacks; with no session open, nothing is told and none opens; a piece for another conversation sends no
  "Reminders for the user" line; a piece starts no 3-minute review.
- **koe live** (test/unit/koe-live-kit.js): the cut method stops her sound and tells the provider as an urgent reminder's cut does, and
  does nothing with no turn of hers sounding; at Gemini's pace (the stand-in's `pace: 1`) the told text goes in within 2 s of the piece,
  not when the provider ends her cut turn; with a note waiting it goes in alone, and the note after her `already_told`, said; nothing of
  it waits past a close or is handed on; it goes nowhere while she answers or a note is in flight; it opens no microphone; two pieces go
  in one turn; a session silent to it is left alone.
- **transcript** (agent-transcript, halves-transcript): the prepared line for Kokoro, one Shiori and Koe carries the words, the title and
  the path, and "Shown by" without `aloud`.
- **context** (agent-context, koe-context): `nowBlock`'s `piece` column; a spot's constraint in both views.
- **koe-tools.test.js:** a new flexible item with a `piece` is a bigger change; one without is still light.
- **builtin-skills.test.js:** `BUILT_IN` with prepare-a-day; each quoted kind word in it is in `KINDS`; its "1 km", and the `CORE`
  line's, is `SPOT_M`.
- **schema.test.js:** `piece` must be a string with a non-space; a `null` patch removes it.
- **now.test.js:** a spot is over as any item is (its end, or half an hour after its start), or at once when in the passed set; `isOver`
  (false for a row with no moment, a piece or not); `upcoming`'s title tie-break; `dayStrip`'s three groups (a row of another day left out,
  a flight, train or ride behind from its departure); `nextStop` skips spots past three of them.
- **pack-plan.test.js:** spots are no pack stops; a day's parts are the same with and without its spots.
- **ics.test.js:** spots are left out and not counted as items with no time.
- **after-journey.test.js:** a spot whose `near` fired is visited.
- **archive.test.js:** a plan item with `piece` and `kind: "spot"` survives export and import, and its `trigger.fired` with it.
- **strings and l10n tests:** the new words in ja, zh-Hans and zh-Hant.

## 12.2 End to end (test/e2e)

A new **plan-ahead.spec.js**, with a trip of made-up places whose day carries pieces, and the trip simulation (src/core/live/simulate.js)
driving a made-up itinerary with an offline stretch and a locked stretch, as the bundled simulation has:
- The Itinerary numbers the prepared day (not another day), shows each piece's line with no Say it, draws no leg to or from a spot, and
  after the locked stretch marks the missed piece "Not heard" (Q-BF 2: the user's pick 2026-11-30, "Keep the mark (Recommended)").
- An item's details show the piece, the right when line for a spot, a stop and a time, and Say it, which speaks through the speech stub;
  a booked stop's booking shows its item's piece.
- The conversation's top bar has Itinerary; it opens the sheet, and phone Back closes it. The Next line drops a spot once its piece is said.
- Driving's strip is the whole prepared day, scrolled to "You", with each piece's line and no Say it (Q-BF 1: chief's decision C339, 2026-11-30, the recommended form); its directions go to the next stop that isn't a spot, also with three spots ahead.
- Passing a spot online: the "Prepared by Shiori" card, the words said, the conversation line, and **no model request** (the stand-in's
  count). The same offline. Locked past one spot and back inside the next: only the next is said. Before any tap after the page starts:
  the card, nothing said (Q-BF 3: the user's pick 2026-11-30, "Accept it (Recommended)").
- With the Itinerary or home's trip card open (fix rounds 1 and 2): a spot passed with voice off is "Not heard" at once, with no hand redraw
  (§7.1); home's card for a happening trip goes on from a spot as its piece is made, and after a reload (§3); the Itinerary open while the phone is locked and
  unlocked inside a spot's circle shows no "Not heard" on the piece annai says in the catch-up, whether read as it is said or on a tap of
  today's tab once its time is over, while a spot whose time is over and that wasn't said is marked (§6.1, §7.1).
- With Live open (the realtime stand-in): with her turn sounding, annai cuts it (✂) and says the piece; the session gets the told turn;
  nothing of the session plays over it.
- In each language, the new words.

Run with them, unchanged: plan.spec.js, drive.spec.js, now.spec.js, live.spec.js, live-koe.spec.js, koe-modes.spec.js,
voice-talk.spec.js, voice-modes.spec.js, roundtrip.spec.js, after-simulate.spec.js, after-recap.spec.js, pack.spec.js,
file-details.spec.js, l10n.spec.js, trace.spec.js.

## 12.3 Real things (RULES #12)

- **The skill on a real model** before merge: "prepare tomorrow" on a made-up trip; she adds spots of kind "spot" with places and
  times, writes pieces in the user's language within the length, uses no "now" words, and keeps the spacing. In Japanese too
  (docs/lessons.md, 2026-11-14: instructions in English for answers in another language).
- **The told turn on real Gemini Live** before merge: Koe says nothing to it (calls `already_told`), answers a question about it, and,
  with a note of Kokoro's waiting, the note is still said after it. Again after fix round 3b (told at once or never), with the default
  quiet spell (30 s), not 300 s: her turn cut (English and Japanese), a note waiting, a question 10 s after, two pieces in one look, a piece
  while her answer is being made (she answers after the piece and is not told), and a piece into a session with no microphone. Look for
  `already_told` within about 2 s, nothing of hers over the piece, the note's line right after the piece ends, no `live-silent`, one
  connection.
- **One real drive** after release, the user's: the circle's size, the piece length and spacing (§4), `NEAR_FIX_M`, and whether pieces
  were missed off screen.

The command: `npm run check` (types, unit tests, size, stamp, catalog, strings), then the e2e specs above with Playwright.

---

# Decisions (2026-11-30)

The spec's 11 open questions, settled.

1. **A said piece's words** stay in the model's transcript, as an offline reminder's do; only the line's reason changes (§5). The
   main session's call.
2. **Driving's strip on a prepared day** is the whole day's numbered list, scrolled to where they are, each stop's piece's first
   sentence under it (§7.3). Q-BF 1: chief's decision C339, 2026-11-30, the recommended form.
3. **The Itinerary button** is built with part 1 (§7.4). The spec's recommendation, kept: its row puts it "with plan ahead's UI"
   (docs/progress.md), and part 1 is the first of that UI.
4. **A spot with no piece** fires nothing (§3). The spec's recommendation, kept.
5. **The driving companion's narration** stays as it is on a prepared day; the first text's §8.3 change is dropped. The main session's
   call.
6. **A piece due while Live's sound plays** cuts in on her at once, as an urgent reminder does (§6.2): the first text's option (b). The
   main session's call (after the revision had a 5 s wait, then the cut: a wait is new state in the live session for a rare overlap).
7. **A piece due while a microphone listens:** the builder checks it in voice-talk.spec.js; if it cuts the listening or is heard as the
   traveller's words, it waits for that listening to end, by Spec §11.3's rule for reminders due while a question waits. The spec's
   recommendation, kept; this revision read nothing that changes it (`remind` says through the speaker whatever listens: my reading of
   loop.js:2165-2181).
8. **A time piece a catch-up finds late** is made and not said (§6.1). The main session's call; that one under 2 minutes late is said
   ("where you are now") is in Calls to confirm.
9. **An unheard spot passed again** within its window is said then. The spec's recommendation, kept.
10. **The pieces' cards** have one title, "Prepared by Shiori". The spec's recommendation, kept.
11. **Spots** stay out of the calendar export (§3). The main session's call.

---

# Calls to confirm

Each place where this revision went beyond the user's words and picks, or beyond the main session's calls:

1. **The catch-up's page-away drop reads `this.shown`** in `#endCatchUp`, not a reason passed in by its five callers (§6.1): the flag is
   already the reason, and it also drops the firings of a catch-up that ended hidden by its fifth caller (live.js:1142), which a
   parameter naming only the page-away caller would let through.
2. **A piece cuts in on Live's sounding turn at once** as annai's urgent reminder does (`#cutIn`), then is said (§6.2): her answer can be
   cut mid-sentence (✂) by a piece. The main session's call over the revision's 5 s wait (`PIECE_WAIT_S`, taken out): no new state in the
   live session for a rare overlap.
3. **The told turn goes in at once, as a text turn of its own, or nowhere** (§6.2; the design check of 2026-11-30, taken by the main
   session, replacing round 1's piece mark in `#notes`): alone by its shape, which is the mechanism for "its `already_told` never settles a
   note"; nothing of it waits. Its wait's mark (`fyi`: silence is an answer) is the check's addition.
4. **`NEAR_FIX_M` = 200 m**, arrived's floor (§4, §10).
5. **A passed spot:** over as any item is, or at once when its `near` fired, from live mode's fired state (`Live.passed(trip)`); the Next line
   draws again on live mode's reminders (§3, §7.4). The first text had it over at its start; the final review's F2 showed it behind, gone from
   the Next line and marked "Not heard" while still ahead.
6. **Spots are no pack stops** (§3): the call's choice, taken as the simpler; limit (d)'s Why loses the draft's "spots every few
   kilometres keep the straight lines near the road", which no longer holds (spots shape neither the pack nor the legs).
7. **A booked stop's piece shows on its booking's details** under its item, as its notes do (§7.2): the call's choice.
8. **A fixed item with no place and a piece:** keeps its "In 15 min" line, and its piece is said at its start beside it (§4). The first text
   dropped the line for one line, not two; the main session reversed it on the final review's F1: it is the line that reaches the traveller
   with the phone locked.
9. **A prepared piece is said only with `voice.unlocked`**, so its entry's `aloud` is true only when sound may play (§5): what Q-BF 2's
   record needs, and Q-BF 3's silent card made explicit. What a voice then does with it is not known when the entry is written (the wait
   for a voice to begin was taken out again, §5); a piece recorded `aloud` and not heard is a known limitation, chief's decision C338 (Q-BH 3).
10. **"Not heard" is literal** (Q-BF 2): with voice off, every passed piece is marked. The other reading, marking only pieces never
    shown, would leave a silent card unmarked.
11. **Spots named through `fixedWords`** in both halves' views, so the recap says the same (§9); and **the recap counts a spot whose
    `near` fired as visited** (journey.js:146), a reader the first text missed.
12. **Say it calls `Voice.say` without `test`**, so the bar follows it and a tap stops it (§7.2).
13. **Koe refuses a new flexible item with a piece** as a bigger change (§2), the form of the call "Koe sets no piece"; and so is moving one
    that has a piece (its start or end): Koe loses voice moves of an item with a piece, which Kokoro makes, checking the words.
14. **Her line for a said piece** is today's reminder line with the piece's reason and the "The user has it" sentence (§5).
15. **Driving's prepared strip, in Q-BF 1's recommended form:** passed stops drawn quieter above "You", the box about three stops high
    and scrolling (§7.3); the pick names the list, not these.
16. **Limit (a)'s draft** adds to the pick, in "What the traveller sees", only what the calls ask (CarPlay with Android Auto unverified;
    the phone's own voice or the card offline until part 5). The spec's own rules for coming back on screen are not in it, and are its
    additions: annai opened inside a spot's circle says its piece; a stop they are still at is said; a time piece under 2 minutes late is
    said ("where you are now").
17. **Kept from the spec's recommendations** without a call: Decisions 3, 4, 7, 9 and 10; the `piece` column in Kokoro's "next in the
    plan"; the replanning skill's step 6; the Trace's "as written"; numbers only on a prepared day; a spot's piece said when annai opens
    inside its circle.

# Plan ahead, part 3: alternatives

A builder's guide to plan ahead's part 3: a meal or a stop keeps other places, each with a line on why and the hours Shiori checked, dated;
one tap swaps one in, offline too, and annai's arrival, its piece, the directions and the day's reminders follow the new place. Places and
items in the examples are made up.

A file:line reference is a fact read in the code for this spec on 2026-12-01 at the tree of 4bea1e405 ("checked"); **(my reading)** marks an
inference. "Part 1" is docs/superpowers/specs/2026-11-30-plan-ahead-design.md (released e0cb4cbae), "part 2"
docs/superpowers/specs/2026-11-30-plan-ahead-2-moments-design.md (released dcb8ed2ba), "Spec" docs/superpowers/specs/2026-10-15-annai-design.md,
"the draft" the design note of 2026-11-29 the user answered (kept on the build machine, not in the repo). Written 2026-12-01 from 11:07 PST by
an Opus xhigh agent, read-only, from the main session's brief.

## The goal, in the user's words (2026-11-29, from the trip; obvious spellings corrected)

4. "for the plan ahead, we are bring in some inspiration from the app shaka guide. which I mean we can plan the drive, have spots along the
   drive, have places for food or other stuff pre-planned ( also have plenty of alternative options ) also maybe have turn by turn
   navigations? this way, user can tune the drive before hand, preview it, and on the day, even completely without internet, can still
   navigate and enjoy their day? albeit without as much flexibility / able to adapt to changes of when shiori is around. I assume shiori on
   the drive on the day just for adaptability, make sure everything is still on track, and can work async ( in the background ) to the user
   as well."
6. "with the plan mode/feature in mind, shiori should be more proactive. in the actual trip, I basically need to ask shiori for everything,
   just like interacting with a chatbot... example: have to ask where to eat, after she recommend places, have to ask for card, after drive to
   the place, have to ask for menu recommendations. ..."
1. "plan for a drive / route / trip before hand, pre generate and download what shiori will say on what waypoint where (also maybe at what
   time) before we are out in the wild with maybe spotty internet."

Standing (2026-11-12): "what I prefer is simple and robust solutions. Again that is #1 in our agent rules. DO NOT miss that. Clever design
sometimes also means accept known limitations early in design phase to avoid scope creeps and bring in more vectors". 2026-10-19: "we are an
agent on the go possibly with spotty internet." 2026-11-30, on request sizes: "yeah measure after the plan ahead is done. and I expect the
context for llm also probably need some change now that plan ahead is one of the core features."

## What is agreed

The user's answers of 2026-11-30 (docs/progress.md, Q-BD): "Pieces on plan items (Recommended)", no mode; the four limits (a) pieces, GPS and
her voice only with annai in front, (b) no turn by turn in annai, (c) "No map for now (Recommended)", (d) no road route; "Text, then clips";
"One tap away"; "Pieces first (Recommended)", then the parts in order.

Part 3's shape (part 1, "The five parts"; docs/progress.md, the row "Plan ahead, part 3"): **a meal or a stop keeps a few other places, each
with a line on why and the hours she checked online that evening, with the date (the offline pack holds no hours, ratings or menus). One tap
swaps one in, as a patch, so Undo works, and the directions, reminders and pieces follow because they are all worked out from the plan item.
An alternative can carry its own `piece`, which the swap's patch copies onto the item with its place and title.** The draft's day: "Arriving
at lunch she says what is good there. If it is closed or full, the alternatives are already on the phone: one tap swaps one in, and the
directions and the later pieces follow. None of that needs internet."

"A few" is the draft's word; the user's own is "plenty" (point 4, above). The number is Open question 1, not settled here (§2.3).

## In short

- **One stored change: a plan item may carry `alternatives`,** a list of other places, each the *where and what* of a plan item: `title`,
  `place`, `why`, `hours` (`{ text, checked }`, the date she checked them), and optionally its own `piece` and `notes` (and `booking`, only so a
  swap is always its own inverse). The item itself may carry `why` and `hours` too: they are the fields a swap moves. No cap in the format.
- **Which items:** a meal, and any other stop where they spend time ("food or other stuff"), flexible, with a place and no booking; never a
  spot, a stay, a flight, train or ride. The skill writes them; the screens and the swap need no guard.
- **How many:** up to five per item, fewer where fewer are worth going to (recommended; Open question 1).
- **The swap** is one function, used by the tap and by Shiori: the chosen alternative's where-and-what fields replace the item's, and the
  item's own go into the list where the chosen one was. A second tap on the old place swaps back to the very same file. Its time, kind,
  `fixed`, priority and id stay.
- **One rule in live mode makes everything follow:** an item's arrival is spent only for the place it was made at. After a swap made at a
  closed place, arriving at the new one says its piece (or wakes her online, or says annai's arrival line offline), and part 2's end comes
  there. Nothing else in the watches changes: they are worked out from the plan on every plan file change.
- **On the screens:** an item's details gain "Other places" (each with why, dated hours, Open in Maps and **Go here instead**) and show the
  item's own why and hours; an Itinerary row says "3 other places". Nothing new on Driving, the conversation or the cards.
- **Shiori swaps with a new tool, `swap_place(path, to)`,** over the same function (she asked aloud or typed, or the place is closed). Koe asks
  Kokoro, as for any bigger change. A swap made by tap is told to no one: she meets it where she reads the plan.
- **Offline the same:** the swap is a local file write; directions are Maps links; the new place's piece is in the file. Alternatives are no
  offline-pack stops.
- **Her context:** nothing more per request but the new tool's definition. Koe's: nothing.

---

## 1. What the traveller sees

The evening before, on Wi-Fi, they say "prepare tomorrow". Besides the spots and pieces of part 1, Shiori keeps four other places for lunch
at Cliffside Diner and three for the afternoon's walk at Gull Point, checks each one's hours for Friday online, and says so in a sentence. In the
Itinerary, lunch's row says "4 other places". Its details show Cliffside's own line on why and "Hours · 11:30–15:00, closed
Wednesdays · checked Thu, Apr 1", then **Other places**: Harbour Grill ("Fish soup and a terrace over the harbour; 2 km on"), its hours checked
the same day, Open in Maps, Go here instead; and the others.

On the day, at 12:05 annai says Cliffside's piece as they pull in. It is full. With no signal, they open the Itinerary (one tap from the
conversation), lunch, and tap **Go here instead** under Harbour Grill. A toast: "Harbour Grill is the plan now. Cliffside Diner is under
Other places." The Itinerary, Driving's strip and its maps card now go to Harbour Grill. Four minutes later, parked at the harbour, annai
says Harbour Grill's piece, word for word, with no model. At 13:00, still there, annai says part 2's line: "Lunch at Harbour Grill: its
planned time is over. Next on the itinerary: Gull Point at 14:30 …". Tapping Go here instead under Cliffside Diner would have put the file
back exactly as it was.

With a connection they could also have told Shiori "Cliffside is full": she reads lunch's other places, switches to the one that fits best,
and says which in a sentence; the row then carries "Changed by Shiori · Undo".

## 2. The stored shape

### 2.1 The fields

On a plan item (`/trip/plan/<name>.json`), three optional fields:

```json
{ "id": "lunch", "title": "Lunch at Cliffside Diner", "kind": "meal", "fixed": false,
  "start": { "at": "2027-04-02T12:00:00+02:00", "tz": "Europe/Oslo" },
  "end":   { "at": "2027-04-02T13:00:00+02:00", "tz": "Europe/Oslo" },
  "place": { "name": "Cliffside Diner", "lat": 12.3456, "lng": 98.7654 },
  "why": "Chowder on the cliff edge, and quick at lunch.",
  "hours": { "text": "11:30–15:00, closed Wednesdays", "checked": "2027-04-01" },
  "piece": "On your left as you park is the diner's lookout. …",
  "alternatives": [
    { "title": "Lunch at Harbour Grill", "place": { "name": "Harbour Grill", "lat": 12.3511, "lng": 98.7702 },
      "why": "Fish soup and a terrace over the harbour; 2 km on.",
      "hours": { "text": "11:00–21:00 every day", "checked": "2027-04-01" },
      "piece": "Harbour Grill sits on the old ferry pier. …" },
    { "title": "Lunch at Dune Café", "place": { "name": "Dune Café", "lat": 12.3398, "lng": 98.7611 },
      "why": "Sandwiches to take to the beach; the quickest choice." }
  ] }
```

- **`alternatives`**: a list of objects, each with the fields of a plan item that say *where and what*: `title` (required), `place`, `why`,
  `hours`, `piece`, `notes`, `booking`. That set is one list in core, `PLACE_FIELDS` in src/core/plan.js, read by the schema and by the swap
  (RULES #10). Everything else of the item (`id`, `kind`, `fixed`, `priority`, `start`, `end`) says *when and what for*, and stays.
- **`why`**: one line, in the traveller's language, as Shiori wrote it: why this place is worth going to.
- **`hours`**: `{ "text": …, "checked": "YYYY-MM-DD" }`: the opening hours she found, as she found them, in the traveller's language, and the
  day she checked them. Both required inside `hours`. Never said by annai (no reader puts it in a piece or a line) and never in a piece (part
  1's skill already bars hours from pieces).
- **On the item too:** `why` and `hours` are allowed on the item itself, because they are what a swap moves onto it: after a swap the item
  shows the new place's line on why and its dated hours. The skill writes them for the item's own place when it writes alternatives (§5.1),
  so the list compares like with like.
- **Why this shape** (each a lessons line, §2.6): a swap that exchanges the same named fields both ways is its own inverse and needs no
  special case; the hours and their date are one reading with its stamp, moved whole, so a swap never makes old hours look new; the date sits
  on each place, where the traveller decides.

### 2.2 Which items carry them

A **meal, and any other stop where they will spend time** (a sight, a walk, a beach: the user's "food or other stuff"), with a place, `fixed:
false` and no booking. **Not** a spot (passed on the road, not stopped at: nothing there is closed or full), a stay (`lodging`), a flight,
train, ferry, bus or coach (booked and fixed), a booked or fixed item (a commitment), or an item with no place (there is nothing to swap).

This is the skill's rule (§5.1), not the code's. The details screen shows whatever alternatives an item has, and the swap works on any item:
a booked item's `booking` moves into the list with its place (it is in `PLACE_FIELDS`), so the booking then draws its own row on its day
(planRows: a booking no plan item stands for draws its own rows, src/core/plan.js:353-373, checked), which is the truth: they hold a reservation they won't use.
No guard is needed for a case the skill rules out and whose result is right (RULES, "a missing guard for a state that can't happen").

### 2.3 How many (Open question 1)

"A few" (the draft) against "plenty" (the user's own word). **Recommended: up to five per item, fewer where fewer are worth going to; no cap
in the format** (RULES #11: no cap until a real need; `piece` has none either). The number lives in one line of the skill, so another answer is
a one-line change. What it rests on, each labelled:

- Offline, the stored list is all the traveller can choose from: the offline pack holds food places by name and position only, with no hours
  (src/core/pack/osm.js `osmRow`, per the inventory), and no screen lists them; a model reads them only online.
- A plan fails in a few ways (closed, full, not what they want now, weather for an outdoor stop): one fallback covers "closed", and a choice of
  kind needs more (**my judgement**, not measured).
- Each alternative costs her one hours look-up that evening, about $0.01 to $0.04 warm a step (part 2 §3.5's arithmetic); look-ups can run side
  by side in one step **(my reading)**. A day of four such items is up to twenty look-ups at five, which part 4's job must fit in the 50 model
  calls of a turn nobody watches (Spec §6.6). The real check (Tests) counts steps, look-ups, time and cost per day at five, so the number can be
  set from a measurement, not this guess.
- Each alternative is about four lines on the details screen (name, why, hours, buttons): five is about one phone screen **(my reading)**.

### 2.4 The schema

In `PLAN_ITEM_SCHEMA` (src/plugins/core-schemas/schemas.js:44-61, checked), the properties' schemas reused, not copied:

```js
why: { type: 'string', pattern: '\\S' },
hours: { type: 'object', required: ['text', 'checked'], properties: { text: { type: 'string', pattern: '\\S' }, checked: { type: 'string', format: 'date' } } },
alternatives: { type: 'array', items: { type: 'object', required: ['title'], properties: /* PLAN_ITEM_SCHEMA's own, picked by PLACE_FIELDS */ } },
```

- The validator takes `format: 'date'` and `pattern` (src/core/schema.js:39-41, checked), and every write and patch of a plan item is checked
  (src/core/workspace.js:308-315, checked), so a bad `checked` or a whitespace `why` is refused at her `patch`, as any bad field.
- An alternative requires only `title`, as a plan item does: a swap moves the item's own fields into the list, and an item may lack a place or
  a why, so a stricter list would refuse a swap. The skill asks for a place with lat and lng; the real check counts it.
- No `additionalProperties: false`, as on the item (an older annai validates the whole item on every patch: a closed list would refuse a newer
  annai's file there).
- No `maxItems` (§2.3).

### 2.5 Old files, older annai, backups, imports, shares

- **Old files** have no `alternatives`, `why` or `hours`: nothing changes for them. Nothing is written back.
- **An older annai** reading a newer trip keeps the fields (the plan item schema forbids none: only `additionalProperties: false` would, src/core/schema.js:56-60, checked) and shows
  none of them; a patch it makes keeps them (merge patch, src/core/patch.js:14-31, checked).
- **Backups, export, import and sharing a trip** carry plan files whole; the archive validates its manifest and events, not plan items
  (src/core/archive.js:312, 577, checked). The said state travels in the log (`trigger.fired` with its `place`, §3.3).
- **The calendar export** (`planToIcs`) exports the item as it stands; alternatives are not events.

### 2.6 The lessons check

Read: /mnt/optane/work/agent-rules/LESSONS.md whole and docs/lessons.md whole (143 lines). The lines that apply, and what they did here:

- "One field, one meaning" (LESSONS, Records): `why`, `hours.text` and `hours.checked` are three fields; "is it open" is never a field.
- "A cached reading of another system's state carries when it was observed … carry the stamp through every rewrite": `hours` is a reading
  with its stamp; a swap moves the object whole, date unchanged.
- "Record uncertainty at the level the user acts on" (and docs/lessons.md, 2026-10-29): the date is on each place's hours.
- "A reader left installed while its writer moves on takes the fields it knows … skips the rest": an older annai ignores them (§2.5).
- "When a model's output needs a fixed shape, ask only for the variable parts … let the program assemble the rest" and "A model that works a
  program like a person gets the person's actions as tools over the same code": `swap_place` takes the item and a title; the program builds
  the swap, the same function the tap uses (§3.7).
- docs/lessons.md, 2026-11-13 ("offer a model a tool only where it holds, fresh, what the tool's input is worked out from"): Koe holds no
  alternatives in its view, so Koe gets no swap tool; the tool re-reads the item and names the titles it found when the one asked isn't there.
- "A step that returns later names the object it started for, not its key" (LESSONS; docs/lessons.md 2026-11-18, an answer checked against
  what is stored where it acts): the screen's tap names the alternative by its title and the swap re-reads the item inside the file's lock
  (`ws.update`, src/core/workspace.js:146-155, checked), never an index drawn earlier.
- "When fixes keep finding another disagreement between two code paths that answer one question, remove one path": one swap function.
- docs/lessons.md, 2026-11-06 ("A change the model made for the user shows where they look, with Undo"): her swap shows on the Itinerary with
  its Undo chip, as any write of hers (src/ui/screens/plan.js:288-310, checked).
- "Never quote words for a model to say" and docs/lessons.md 2026-11-14: the skill texts describe what to write; the tool's words are English.
- A format's list of kinds (LESSONS; docs/lessons.md 2026-11-17): no new kind; "meal" and the stop kinds already read through `KINDS`.

A lessons entry is owed for the arrival's spent rule (§3.3): see "Every place the change must reach".

## 3. The swap

### 3.1 What one tap writes

One pure function in src/core/plan.js, `swapPatch(item, k)`, gives the merge patch (RFC 7396: arrays are replaced whole, `null` removes a
key: src/core/patch.js:1-31, checked):

| Field | Becomes |
|---|---|
| each of `PLACE_FIELDS` (`title`, `place`, `why`, `hours`, `piece`, `notes`, `booking`) | the chosen alternative's value, or `null` (removed) where it has none |
| `alternatives` | the same list, with the item's own `PLACE_FIELDS` (those it has) as one entry at index `k`, where the chosen one was |
| `id`, `kind`, `fixed`, `priority`, `start`, `end` | unchanged |

- **Its own inverse:** applying `swapPatch(x, k)` twice gives `x` back, field for field and in the list's order (a test pins it for every `k`).
- **`swapPlace(ws, scope, path, to, opts)`**, beside it, does the write: in `ws.update` (the file's lock: what is stored is read, then the new
  item written, src/core/workspace.js:146-155, checked) it finds `to` among the item's alternatives (`findAlternative`: by title, else by
  place name, ignoring case and runs of spaces; the first that matches) and writes `mergePatch(item, swapPatch(item, k))` with `opts.author`.
  Not found: it refuses with a code of its own (`not-among`) and writes nothing. The schema check runs on that write as on any.
- `alternativesOf(item)` reads the list for every reader: an array's entries that are objects with a title; anything else reads as none.
- **Notes move with the place.** A plan item's notes are mostly about its place (the plan-a-trip skill's own example: "Window table if they
  have one.", skills/plan-a-trip/SKILL.md, checked), and annai says them after the piece on arriving (src/core/live/plan-watches.js:200-201,
  checked): left on the item, the old place's parking or table notes would be said at the new one. A note about the slot ("keep it short")
  goes into the list with the old place and comes back with it.

### 3.2 Undo

- **The traveller's swap:** tapping Go here instead under the old place, now in the list where the chosen one was, writes the same file back
  (§3.1). Every write also stays in the file's history, which Change it opens (src/ui/screens/file.js:240-256, Restore per version, checked).
  The Itinerary's Undo chip is for Shiori's changes only (`beforeShiori`, src/core/plan.js:436-447, checked), so a swap by tap shows none, as
  any change by the traveller.
- **Shiori's swap** is a write of hers: the row shows "Changed by Shiori · Undo", which brings back the version before her writes (checked as
  above).

### 3.3 What a swap resets and keeps

The watches are worked out from the plan on every plan file change (src/core/live/live.js:1211-1213, `#changed` → `#loadPlan`, checked) and
never stored; what has fired is kept per watch id (`plan:<file name>:<event>`, src/core/live/plan-watches.js:160, checked) in live mode's
memory and in the log's `trigger.fired` entries, recalled at a start (live.js:1288-1292, checked). A swap keeps the item's file, so it keeps
every watch id.

**The one change: an arrival is spent for the place it was made at.** `#spent` (live.js:1830-1840, checked) today binds leave, late and
coming-up to the item's time (`forAt`, live.js:1928-1931, checked); its comment says "an item moved later gets them again; arriving stays
arrived". It gains: an
`arrived` watch is spent only when its last firing's `place` has the watch's place's lat and lng. The data is there: an arrival's firing
carries the item's place (`place: w.place`, plan-watches.js:454, checked), `#made` logs it and keeps it (live.js:1689-1694, checked), and a
start recalls it (live.js:1291, checked). An older firing with no `place` stays spent. A new arrival replaces the last firing, so the newest
place counts, also after a restart (the log is read in order; **my reading** of `#recall`).

Why exact coordinates, not "within the arrival circle": in a town the alternatives are often within the 300 m circle of each other; a circle
would leave the new place's arrival spent and its piece unsaid. With exact coordinates, a swap to a place inside the circle where they already
stand fires its arrival at the next look (they are inside it, and have been stopped there: plan-watches.js:438-455, checked), so its piece is
said as they choose it **(my reading)**; that is "where they are now". The cost is a moved pin: an item whose coordinates Shiori corrects after
its arrival arrives again (Known-limitation draft 2).

| What | After a swap |
|---|---|
| `arrived`, with a piece or none | spent only for the place it was made at: arriving at the new place makes it again: the new piece said as written (part 1), or online her arrival wake ("what to order", part 2's on-the-day), or offline annai's arrival line |
| `ended` (part 2) | spent if made (once). If not, it comes at the new place on a fix inside it after the end; its gate, "an arrival of the item was made" (`m.fired`, plan-watches.js:461, checked), reads any arrival of the item, so the one at the first place counts (Known-limitation draft 1) |
| `off-plan` | spent if made; its gate reads any arrival of the item too (:492), so a swap made at the first place wakes nobody "off plan" on the way to the second |
| `leave`, `late`, `coming-up` | fixed items only, which carry no alternatives (§2.2); bound to the time as today |
| the next item's leave reminder | with no fix, counts from the new place (`prev`, plan-watches.js:209, checked) |
| `linger` | the new place is a plan place |
| Driving's strip, its maps card, the Itinerary's legs | worked out from the item: the new place |
| her own watches (`watch_set`) | unchanged: hers, not the plan's |
| "Not heard" (part 1) | read by the item's path (`heardPieces`, src/core/plan.js:168-176, checked): a piece heard at the first place counts for the item (Known-limitation draft 3) |
| the trip's recap | reads the item as it stands; "visited" is any arrival of the item (src/core/after/journey.js:147, checked) |
| Replay's stamps | one per arrival made, each named by the place it was made at (stamps.js:17-19, 38, checked): the first place's and the second's |

A swap before any arrival of the item resets nothing: nothing of it is spent yet.

`m.fired` stays "any firing" (live.js:1377, checked): reading it per place would wake her "off plan" for a choice they just made, and would
take part 2's end from someone who came back on screen at the new place after its arrival window closed **(my reading)**.

**Part 1's Deferred entry "A piece said again once when its item gains or loses a place"** (docs/limitations.md) planned its own change
"right after part 2": a piece's said state read by its path. Part 3 does not take it in. Read by path alone, a swapped-in place's piece would
read as said and never come, which undoes this section. Under part 3's rule, giving an item a place or moving its place already says its
piece on arriving there, by design; what stays of the entry is an item losing its place, and a spot becoming a stop or a stop a spot at the
same place. Its fix, when made, keys a piece's said state by the item's path and its place (coordinates, or none), not its path alone (Open
question 2). The entry's text changes with part 3's merge ("Moving it in time keeps it said; moving it to another place says it again on
arriving there").

### 3.4 What the traveller sees after it

- The details screen draws again: the new place's title, place, why, hours, piece (with Say it, part 1) and notes; the old place first where
  the chosen one was in Other places.
- A toast: "{new title} is the plan now. {old title} is under Other places." (toasts have no actions: src/ui/notices.js:282-287, checked).
- The Itinerary, Driving's strip and maps card, and Koe's next view show the new place (they read the plan file). Nothing is said, and no
  line is written in the conversation.

### 3.5 What Shiori and Koe learn of it, and when

- **A swap by tap is told to no one.** It is a file write by the traveller, as the Itinerary's Undo chip and Change it are today, which tell
  her nothing either. She meets it where she reads the plan: Koe · Chat's view, made at every turn (src/core/agent/halves.js:1381-1387,
  src/core/koe/context.js:31-73, checked: today's and tomorrow's rows with their places); her own block's "next in the plan", for coming items
  only (src/core/agent/context.js:182, `x.at >= now`, checked); the new place's arrival wake or its piece's line in her transcript ("the piece
  you wrote ahead for "Lunch at Harbour Grill""); and any `read` of the item. A live session reads the trip's view when it opens
  (halves.js:830, checked), so one open during the swap has the old place until it closes. Asked right after a swap of an item already begun,
  she may speak of the old place (Known-limitation draft 4). Why not tell her: a line or a wake for it is a new log type read by every half
  (transcript.js, Koe's transcript, Live's session line) for a moment her next look at the plan settles, and a wake that ends in sleep is what
  the user asked to avoid (2026-11-16).
- **A swap by Shiori** is her own tool call: her transcript has it, and she tells the traveller (and Koe, through her note) in her turn.

### 3.6 Offline

The same as online: the tap writes the file on the phone (`ws.update`), live mode re-reads the plan, and the new place's arrival comes there.
Directions are Apple or Google Maps links (limit (b)): Maps navigates on its own offline maps. The new place's piece is in the file; with no
connection it is said in the phone's own voice where it speaks offline, else shown on its card (part 1, limit (a)); an alternative with no
piece gets annai's arrival line ("Harbour Grill: Lunch at Harbour Grill."), as any offline arrival today (plan-watches.js:201, checked). Its
hours are what she stored, dated.

**Alternatives are not offline-pack stops.** `planStops` reads the plan items with a place (src/core/pack/plan.js:101-117, checked), not
their alternatives. Why: offline the pack serves live mode's place names and the models' `nearby`, and the models need a connection anyway
**(my reading)**; an alternative near its item is inside the item's 5 km stop circle already (`STOP_M`, pack/plan.js:26, per the inventory);
each one farther than 1 km from every stop would add an OpenStreetMap part of 35 to 54 s of Wi-Fi (part 1 §3). After a swap the new place is
a plan stop like any, and the keeper downloads round it at the next Wi-Fi by itself (keeper.js, per the inventory).

### 3.7 Who swaps

- **The traveller, by one tap** on Go here instead in the item's details (§4). Offline too. Nothing asks first: a swap destroys nothing and the
  same tap undoes it (RULES #6).
- **Shiori, asked aloud or typed** ("Cliffside is full", "go with the second one"), with a connection: a new tool, `swap_place`, over
  `swapPlace` (§5.4). Why a tool and not her `patch`: a swap by `patch` means rewriting the whole list by hand (arrays are replaced whole), the
  old place's fields copied in, which a model gets wrong and pays output for; and two code paths for one swap can disagree (the lessons above).
- **Koe asks Kokoro.** Koe's light changes are one flexible item's start, end, notes or priority, or one new flexible item with no piece
  (src/core/koe/tools.js:30-46, checked); a patch of a place or a title is "a bigger change", and Koe has no `swap_place` (its tools are a fixed
  list, tools.js:5, checked). Why not give it Koe: Koe's view holds no alternatives, so it would read the file first or guess a title (the
  2026-11-13 lesson); Kokoro swaps a few seconds later.
- **Koe writes no alternatives:** `lightChange` refuses a new flexible item that carries `alternatives` as it refuses one with a `piece`
  (tools.js:39, checked: one condition more), since an alternative may carry a piece, and only Shiori writes pieces (part 1 §2).

## 4. On the screens

### 4.1 An item's details (src/ui/screens/item.js)

- **The item's own why and hours,** after its facts (item.js:41-51, checked), drawn by the same helper as each alternative's: the why as her
  words (marked with her words' language, `wording(app, true)`, as the piece is: item.js:77-110, checked), then "Hours · {her text} · checked
  {date}", the date by `day(checked, true)` (src/core/intl.js:174, checked), the screens' own short day. No hours stored: no line (there is no "checked and
  none" state to tell apart from "not checked").
- **Other places**, a section after "What Shiori says here" (item.js:53, checked), only when `alternativesOf(item)` has entries. Each: its
  title, its place's name, its why, its hours line, then **Go here instead** and Open in Maps (with a place: `mapsUrl(place, platform())`,
  src/ui/cards.js:14, checked). Its piece is not shown here: it is said on arriving after a swap, and read in full once swapped in.
- **Go here instead** calls `swapPlace(ctx.ws, id, path, title, { author: 'user' })`, then the toast and `ctx.render()`. `not-among` (the list
  changed since the screen was drawn): the toast "That place isn't among this item's other places any more." and a redraw; a storage or
  schema error: as a file write's error is told elsewhere (`explainStorageFull`, else `messageOf`).

### 4.2 The Itinerary (src/ui/screens/plan.js)

A row of a plan item with alternatives says how many, as a quiet line inside its link, after its piece line (plan.js:254-258, checked): "4 other
places". Every day, prepared or not. The row stays the link to its details. Why: previewing and tuning the day ("tune the drive before hand,
preview it") is reading the Itinerary; at a closed place, the row says where the list is.

### 4.3 Not on the screens

Driving (part 1 kept it free of taps: a screen used while moving), the conversation, the arrival piece's card (an action there would change
the reminder card's path, which only a prepared arrival has; the Itinerary is one tap from the conversation's top bar for every arrival), and
Kokoro's or Koe's cards.

### 4.4 Words, in four languages

The English source, then l10n/ja.tsv, zh-Hans.tsv, zh-Hant.tsv (drafts to the style files ja-style.md and zh-style.md and the strings check;
"Open in Maps" exists already):

| English | ja | zh-Hans | zh-Hant |
|---|---|---|---|
| Other places | ほかの候補 | 备选地点 | 備選地點 |
| Go here instead | こちらに変更 | 改去这里 | 改去這裡 |
| {0} is the plan now. {1} is under Other places. | {0}に変更しました。{1}は「ほかの候補」にあります。 | 已改为“{0}”。“{1}”已移到“备选地点”。 | 已改為「{0}」。「{1}」已移到「備選地點」。 |
| Hours | 営業時間 | 营业时间 | 營業時間 |
| checked {0} | {0}に確認 | {0}查询 | {0}查詢 |
| # other place / # other places | ほかの候補#か所 | 另有 # 个备选地点 | 另有 # 個備選地點 |
| That place isn't among this item's other places any more. | この場所は、もうほかの候補にありません。 | 这个地点已不在备选地点中。 | 這個地點已不在備選地點中。 |

Her words in `why` and `hours.text` are in the traveller's language as she wrote them (the Languages section), as a piece's are.

## 5. The skill text, and the tool

English for her, describing what to write, quoting nothing for her to say (docs/lessons.md, 2026-11-14). Each is checked on a real model
before merge (Tests).

### 5.1 prepare-a-day (skills/prepare-a-day/SKILL.md)

- The description gains the alternatives: `"When the user asks you to prepare a day or a drive ahead (\"prepare tomorrow\"): spots along the
  way, other places for meals and stops, and the words annai says at each stop and spot by itself, with no model and no connection."`
- In the first paragraph, "A piece is said once: … giving its item a place, taking its place away, or turning a spot into a stop or a stop
  into a spot says it once more." becomes "… giving its item a place, moving its place (swap_place too), taking its place away, or turning a
  spot into a stop or a stop into a spot says it once more, on arriving there."
- A new section after "Writing a piece":

```markdown
## Other places for a meal or a stop
On the day a place can be closed or full, or not what they want then. A meal, and a stop where they will spend time (a sight, a walk, a beach), keeps other places, so they can switch with one tap, with no connection.
- Only on items with a place, fixed false and no booking: not a spot, a stay, a flight, train, ferry, bus or coach.
- Up to five, fewer where fewer are worth going to: places you would be glad to send them to, near the item's place or on the way, that differ from each other and from the plan (the kind of food, quick or sit-down, indoors when the plan is outdoors). Use nearby, guide and web_search.
- For each, and for the item's own place: look up its opening hours now (web_search, or fetch its own page or listing), for the item's day of the week. Write what you found, short and in the user's language, with today's date: "hours": { "text": "…", "checked": "YYYY-MM-DD" }. Found none: leave hours out. Never write hours you didn't find.
- "why": one line in the user's language: what it is known for, and what it gives that the plan doesn't. Write one for the item's own place too.
- "title": as the item's title would read with this place in it; "place" with name, lat and lng. A piece of its own where something is worth saying on arriving, by the rules for a stop's piece: annai says it there if they switch.
- One patch for each item, the list whole: patch({ path: "/trip/plan/<item>.json", changes: { why: "…", hours: { … }, alternatives: [ { title, place, why, hours, piece }, … ] } }).
- If the item's own place is closed at its time, say so, and offer the best of its other places.
```

- "After" gains: name the items that have other places, and say they are in each item's details.

The number "five" is Open question 1's (a test pins it with the answer). Why a piece per alternative only where worth it: it is what makes the
new place speak on arrival with no connection (the draft's own day); without one, online she is woken at the arrival (on-the-day), offline annai
says its arrival line. Each costs her 60 to 90 words of writing; the real check counts how many she writes and whether they keep the rules.

### 5.2 on-the-day (skills/on-the-day/SKILL.md)

Under "Arriving at a stop", one bullet:

```markdown
- They say it is closed or full, or not what they want: if the item has other places (read it), switch to the one that fits best now with swap_place, and say which and why in a sentence; the others are one tap away in its details. With none, suggest one or two near here.
```

Why she switches herself and doesn't ask: the replanning skill's "ask only when there is a real choice" (skills/replanning/SKILL.md, step 4,
checked), the user's point 6 ("I basically need to ask shiori for everything"), and one tap switches again.

### 5.3 replanning (skills/replanning/SKILL.md)

Step 3 gains a sentence: `A flexible item with other places (read it): when one fits the new plan better (nearer, open at the new time), switch to it with swap_place.` Step 6 ("A moved or swapped item's piece may no longer fit") stays.

### 5.4 The tool: `swap_place`

Beside `patch` in the Files plugin (src/plugins/files/index.js:258-275, checked), with its helpers (`where`, `writable`, `turnOf`: :36-38,
checked; `turnOf` marks a hand-over's writes for its Undo). Kokoro's and one Shiori's (registered tools); not Koe's.

```js
name: 'swap_place', group: 'Files',
description: 'Switch a plan item to one of its other places. A plan item may carry "alternatives": other places for it, each with its title, place, why, the hours you checked with the date, and maybe its own piece (the prepare-a-day skill writes them). The one you name takes the item\'s title, place, why, hours, piece and notes, and the item\'s own go into the list where it was, so the same call with the old title switches back; the time stays. Use it when the user picks one, or says the planned place is closed or full: then switch to the one that fits best and say which. annai\'s arrival, its piece and the directions follow the new place.',
input: { type: 'object', properties: { path: PATH, to: { type: 'string', description: "the other place's title, or its place's name" } }, required: ['path', 'to'] },
```

Its answer: `Switched /trip/plan/lunch.json to "Lunch at Harbour Grill"; "Lunch at Cliffside Diner" is among its other places now.` Not
found: an error naming the titles there are (`… has no other place called "X". Its other places: "…", "…".`), or that the item has none.

No line in her core instructions (src/core/agent/instructions.js, `CORE`): the tool's description names the field and when to use it, and
part 2's real check found skills unread on ordinary asks (0 of 6), so the tool, which is in every request, is the one place that reaches her
when the traveller says a place is closed (part 2 §5.2).

## 6. Her context and Koe's

| What | Carried | Why |
|---|---|---|
| Kokoro's and one Shiori's now block | nothing new | point 2: a list read rarely isn't grown into every request; she reads the item when a place fails |
| their tool list | `swap_place`'s definition, about 0.8 KB (**my estimate** of §5.4's text), in the cached prefix | the one way she knows alternatives exist and how to use them, without a skill |
| Koe's `<today>` view | nothing new: its rows already show the item's current title and place (koe/context.js:40-50, checked) | Koe doesn't swap |
| a read of an item | the whole file, alternatives included: up to about 4 KB for five with pieces **(my estimate)** | only when she reads it |

How much plan ahead costs and saves per request is the measurement the user asked for after plan ahead; part 3 adds one tool's definition to
it. The Deferred entry "On a prepared day, Shiori's own "next in the plan" can be all spots, and keeps a spot already passed" (docs/limitations.md)
is where an item already begun, missing from her block, belongs too (Known-limitation draft 4).

## 7. With Live open, each voice mode, no voice

Part 3 differs from parts 1 and 2 nowhere:

- **The swap** writes a file and makes no sound, in every mode. Nobody is told (§3.5); a live session open then keeps its view from its open.
- **Her swap**, asked, is an ordinary turn of hers: said, shown or live as her turns are in that mode.
- **The new place's piece** is part 1's: said as written by annai through the reminders' path, Live cut and told as for any piece, a silent
  card before the first tap. **Its end** is part 2's.

## 8. Numbers and their reasons

| Number | Value | Reason | Revisit |
|---|---|---|---|
| other places per item | up to five, fewer where fewer are worth going to (skill) | §2.3: a judgement against "plenty" and one evening's look-ups; not measured | Open question 1; the real check's counts per day |
| a cap in the format | none | RULES #11: no cap until a real need (as `piece`) | a real file or a screen that misbehaves |
| `hours.checked` | a date, to the day | the agreed "with the date"; opening hours change by the day of the week, not the hour **(my reading)** | — |
| the same place, for a spent arrival | the same lat and lng, exactly | §3.3: alternatives in a town sit within the 300 m circle of each other; both numbers come from the same file, so equal text reads as equal numbers **(my reading)** | a trace showing arrivals repeated after a pin correction |

## 9. Not in part 3

A map of the alternatives (limit (c)); a route through them (limit (d)); alternatives for spots, stays, rides or booked items; annai checking
hours itself, or on the day; ratings, prices or menus stored; an alternative's piece read out from the list; an action on the arrival card; Koe
swapping; a conversation line or a wake for a swap by tap; alternatives as offline-pack stops; Prepare the day as one job (part 4); clips
(part 5).

---

# Known-limitation drafts

For the main session to ask about, each its own question (RULES, "Known limitations need the user's OK"); none is written until the user or
chief agrees. Each also gets a line in the README's Itinerary section once approved.

### 1. After a swap, the first place's arrival counts for the item's end
- **Kind:** known limitation (it could instead widen the approved entry "An item's end can come minutes after the traveller sat down", C371).
- **What the traveller sees:** they switch lunch at the first place and reach the second only after lunch's planned end, with annai on screen:
  annai says lunch's planned time is over, and what is next, as they sit down. (Part 2 says nothing at the end of an item they reached only
  after its end; after a swap, the arrival annai saw at the first place counts.)
- **Why:** the end's gate reads any arrival of the item; reading it per place would also wake Shiori "off plan" right after a swap to a place
  over 3 km away, and take the end from one who came back on screen at the new place late.
- **Revisit when:** a drive shows such ends, or Q-BK 2's answer changes the end's gate.

### 2. An item's arrival, and its piece, come again when its place moves
- **Kind:** known limitation.
- **What the traveller sees:** after they switched to a second place and its arrival came, switching back to the first while there says the
  first place's piece again (or, with no piece, Shiori is woken for the arrival again online); and an item whose pin Shiori moves after they
  arrived arrives again where the pin now is.
- **Why:** an arrival is spent for the place it was made at, so a swapped-in place speaks on arrival (§3.3); remembering every place an item
  arrived at is more state for a back-and-forth or a corrected pin.
- **Revisit when:** a trace shows pieces repeated this way.

### 3. After a swap, the new place's missed piece isn't marked "Not heard" when the first place's was heard
- **Kind:** known limitation.
- **What the traveller sees:** they heard the first place's piece, switched, and annai was off screen as they reached the second: the
  Itinerary shows no "Not heard" beside the second place's piece. Its details still show it, with Say it.
- **Why:** "Not heard" reads which items' pieces were heard by the item's path (part 1, Q-BF 2); telling two pieces of one item apart needs a
  field the said entry doesn't carry, or matching on words.
- **Revisit when:** a drive shows it, or the said state is keyed by path and place (Open question 2).

### 4. A swap made on the screen isn't told to Shiori
- **Kind:** known limitation.
- **What the traveller sees:** right after they switch a place by tap, Shiori may still speak of the old one: her own list of what is next
  holds coming items only, so an item already begun (lunch switched at the closed restaurant) isn't in it, and a Live session open as they
  switched keeps its view until it closes. Koe · Chat sees the new place at once; the new place's arrival or piece tells her when they get
  there; asked "where are we eating?" she may read the plan, or answer from the conversation.
- **Why:** telling her would be a new log line read by every half, for a moment her next look at the plan settles; a wake for it would be one
  she sleeps through (the user, 2026-11-16).
- **Revisit when:** a trace shows her naming a place switched away; or the context measurement after plan ahead changes her block (the
  Deferred entry "On a prepared day, Shiori's own "next in the plan" …", which this widens: "an item already begun" too).

---

# Every place the change must reach

**Stored data and its readers**
- src/plugins/core-schemas/schemas.js: `why`, `hours`, `alternatives` in `PLAN_ITEM_SCHEMA` (§2.4), the alternative's properties picked from
  the item's by `PLACE_FIELDS`.
- src/core/plan.js: `PLACE_FIELDS`, `alternativesOf`, `findAlternative`, `swapPatch`, `swapPlace` (with its `not-among` code).

**Live mode**
- src/core/live/live.js: `#spent` binds `arrived` to the place its last firing was made at (§3.3). Nothing else: `m.fired`, the catch-up, the
  relay, `passed()` unchanged.

**Tools**
- src/plugins/files/index.js: `swap_place` (§5.4).
- src/core/koe/tools.js: `lightChange` refuses a new flexible item with `alternatives` (:39).

**Screens**
- src/ui/screens/item.js: the item's own why and hours; Other places; Go here instead; the toast and errors (§4.1).
- src/ui/screens/plan.js: the row's count (§4.2).
- src/ui/base.css: the section, its entries, the count line.

**Skills**
- skills/prepare-a-day/SKILL.md (§5.1), skills/on-the-day/SKILL.md (§5.2), skills/replanning/SKILL.md (§5.3); then `npm run stamp`, so
  shell.json lists the changed files and the service worker keeps them (part 1's note).

**Words**: the seven strings of §4.4 in l10n/ja.tsv, zh-Hans.tsv, zh-Hant.tsv (and what the strings step builds from them).

**Not changed (checked):** src/core/live/plan-watches.js (the watches take the item's current place: rebuilt on every plan change), the
offline pack (`planStops`, §3.6), src/core/ics.js, Driving (src/ui/screens/drive.js), the conversation (talk.js), both halves' context
(context.js, koe/context.js), transcript.js, halves.js, the push relay (it mirrors leave and coming-up only: live.js:614, checked),
backups and import (§2.5).

**Docs**
- The main spec: §4.4 (a plan item's `why`, `hours`, `alternatives`), §7.2 (the tools: `swap_place`; Koe's light changes refuse a new item with
  alternatives), §11.3 (an arrival is spent for the place it was made at; a piece said once "for its place"), §16.2 (an item's details: its why
  and hours, Other places; the Itinerary row's count).
- Part 1's spec, "The five parts", Part 3: "a few" as Open question 1 answers it.
- README, "Itinerary and bookings": other places and Go here instead; one line for each approved limitation.
- docs/limitations.md: the Deferred piece-repeat entry's text (§3.3); the Deferred "next in the plan" entry widened (draft 4); the approved
  drafts (the main session).
- docs/lessons-full.md and docs/lessons.md, 2026-12-01 (the main session's call; proposed): **An arrival is spent for the place it was made
  at**: a one-time event of a record is spent for what it fired on (a time, a place), not for the record: when that moves (a plan item's
  place swapped for another), the event comes again; and compare exactly what it fired on, not within a tolerance, where two real choices can
  sit inside the tolerance. (Part 1's "moving it to another place keeps it said" read the arrival as the item's; a swap at a closed place
  proved it wrong.)
- docs/progress.md: part 3's row (the main session).

---

# Tests

## Unit (test/unit)

- **plan.test.js:** `PLACE_FIELDS`; `alternativesOf` (no list, a non-array, entries with no title: none); `findAlternative` by title, by
  place name, ignoring case and runs of spaces, the first of two, -1; `swapPatch` field by field (the chosen one's value or `null`; the item's
  own at `k`, the others as they were; `id`, `kind`, `fixed`, `priority`, `start`, `end` untouched; a booked item's `booking` moves into the
  list); for a list of five, for every `k`, `mergePatch` twice gives the item back exactly (RULES #12: every outcome, not a sample).
  `swapPlace` through a workspace: the item re-read in the lock (a write between drawing and tapping: the title found again; gone: `not-among`
  and nothing written); `author` kept (`user`, `shiori`); a schema refusal leaves the file as it was.
- **schema.test.js:** `why` with a non-space; `hours` needs `text` and `checked`, `checked` a real date; `alternatives` an array of objects
  with a `title`; an alternative's fields checked as the item's; extra fields kept.
- **live engine** (test/unit/live-kit.js): an arrival made at the first place; the item's place swapped: arriving at the second makes its
  arrival, says its piece (`remind`, no model call), and logs a firing with the second place; online with no piece, the arrival wake names
  the second place; offline, annai's arrival line. A new name with the same lat and lng: still spent. An old firing with no `place`: spent. A
  restart after both firings: spent for the second (recalled in order). The end after a swap fires at the second place on the first's arrival
  (draft 1); off-plan stays quiet after a swap made at the first place (its gate). Swapped back before the second arrival: the first is not
  said again; after it: said again (draft 2, pinned). A swap before any arrival: the second's arrival comes as any.
- **koe-tools.test.js:** a new flexible item with `alternatives` is a bigger change; a patch of `alternatives`, `title` or `place` is too
  (already, by `MOVABLE`).
- **the tool** (beside the Files plugin's tests): `swap_place` by title, by place name, in another case; an unknown title's error names the
  titles there are; an item with none says so; the write is Shiori's with a hand-over's mark; the answer's words.
- **builtin-skills.test.js:** prepare-a-day names `alternatives`, `why`, `hours` with `text` and `checked`, and the number of Open question 1;
  on-the-day and replanning name `swap_place`, which is a registered tool; the tool's description names `alternatives`.
- **strings and l10n tests:** the new words.

## End to end (test/e2e)

A new **plan-alternatives.spec.js**, with a made-up day: lunch at Cliffside Diner (12:00 to 13:00, a piece) with three other places (one with
a piece, one with no hours), and Gull Point at 14:30:
- The Itinerary's row says "3 other places"; the details show lunch's own why and "Hours · … · checked …" in the screens' language, then Other
  places with each why, hours (none for the one with no hours), Open in Maps and Go here instead.
- Go here instead: the toast; the details now show Harbour Grill, its why, hours and piece; Cliffside Diner is in the list where Harbour Grill
  was; the file equals `swapPatch`'s result; the row has no Undo chip; Driving's strip and maps card and the Itinerary's leg go to Harbour
  Grill. Go here instead under Cliffside Diner: the file is as it was, value for value.
- The trip simulation: arriving at Cliffside, its piece; the swap; parked at Harbour Grill, its piece, with **no model request** (the
  stand-in's count); the same offline; at 13:00 inside Harbour Grill, annai's end line (part 2).
- A swap by Shiori (the stand-in calls `swap_place`): the row's "Changed by Shiori · Undo"; Undo brings lunch back to Cliffside.
- A list changed after the details were drawn (a write by the stand-in): the tap's toast says the place isn't among them, nothing written.
- In each language: the new words.

Run with them, unchanged or updated with a reason: plan-ahead.spec.js, plan-moments.spec.js, plan.spec.js, drive.spec.js, live.spec.js,
file-details.spec.js, roundtrip.spec.js (an item with alternatives survives export and import), l10n.spec.js, trace.spec.js.

## Real things (RULES #12)

Before merge, on the free Gemini keys parts 1 and 2's real checks used (gemini-3-flash-preview as Kokoro's and Koe · Chat's model,
gemini-3.8-live for Koe · Realtime), through the agent with the real skills, as those checks ran (the build machine's notes):

- **prepare-a-day writes other places,** on a made-up day with two meals and two other stops, a spot-worthy drive, one booked dinner and a
  stay: 3 runs in English, 3 in Japanese (part 1's second check's size). It must show: alternatives on meals and stops only (none on the spot,
  the stay or the booked dinner); at most the skill's number per item; each with a title, a place with lat and lng, a why in the user's
  language, and `hours` with `checked` the run's date, its text found in a look-up's result in the run's trace (count hours written with no
  such result: expected none); the item's own why and hours; no hours or prices in any piece (part 1's pins); the patch accepted by the schema
  (count refusals). Counted for Open question 1 and part 4's budget: model steps, look-ups, wall time and cost per day.
- **A swap asked,** 5 runs each in English and Japanese: "Cliffside Diner is full" typed, then said, with one Shiori, with Koe · Chat and
  Kokoro, and with Koe · Realtime; and "go with the second one" after she named them. It must show: she reads the item and calls `swap_place`
  with a title that is there (count invalid calls: expected none), says which in a sentence, the second one named is the one switched; Koe
  asks Kokoro and patches nothing; seconds from the ask to the write.
- **One real drive after release,** the user's: whether a swap at a closed place leads to the new piece on arrival, and whether five are too
  many or too few.

The command: `npm run check` (types, unit tests, size, stamp, catalog, strings), then the e2e specs above with Playwright. The size budget
grows by the feature's own bytes, with its reason, as parts 1 and 2's did.

---

# Open questions for the main session

1. **How many other places: "plenty" or "a few".** The user's own word is "plenty" (point 4); the agreed shape's "a few" is the draft's. The
   number is a judgement, not a measurement (§2.3). *Recommended:* up to five per meal or stop, fewer where fewer are worth going to, no cap in
   the format, the real check's counts per day reported with the answer. Other answers: three (the draft's "a few"); no number, she keeps as
   many as are worth it; more (eight). Flagged for the user (through chief), as it may read lower than their "plenty"; any answer is one line
   of the skill and one test.
2. **Part 1's Deferred piece-repeat entry.** Part 3 doesn't take it in; its planned fix (a piece's said state by its path alone) would undo
   §3.3 (a swapped-in place's piece would never come). *Recommended:* it stays Deferred, narrowed to an item losing its place and a spot
   becoming a stop or a stop a spot at the same place, its fix keyed by the item's path and its place, its text changed with part 3's merge.

# Calls to confirm

Each place this spec went beyond the user's words, the draft, the agreed shape or parts 1 and 2:

1. **An alternative is a plan item's where-and-what** (`title`, `place`, `why`, `hours`, `piece`, `notes`, `booking`: `PLACE_FIELDS`), and the
   swap exchanges exactly those both ways, so it is its own inverse. Notes and a booking move with the place (§3.1, §2.2).
2. **The item itself may carry `why` and `hours`,** and the skill checks the planned place's hours too (beyond "each alternative"): the swap
   moves them onto the item, and the planned place's hours are the likeliest to matter (§2.1, §5.1).
3. **`hours` is one object, `{ text, checked }`,** `checked` a date; never said by annai (§2.1).
4. **The traveller's Undo is the swap itself:** the old place goes back into the list where the chosen one was, so Go here instead under it
   writes the same file back; no Undo chip for a swap by tap, as for any change of theirs (§3.2).
5. **An arrival is spent for the place it was made at, by exact coordinates,** for every move of an item's place, not only swaps (§3.3): it
   reverses part 1's "moving it to another place keeps it said" for arrivals; drafts 1 and 2 are its costs. `m.fired` stays "any arrival".
6. **A new tool, `swap_place`, for Kokoro and one Shiori, not Koe;** no `CORE` line (§5.4, §3.7).
7. **Koe refuses a new flexible item with `alternatives`** (one condition in `lightChange`), the form of "only Shiori writes pieces" (§3.7).
8. **Told to no one:** a swap by tap writes no conversation line and wakes nobody (§3.5; draft 4).
9. **She switches by herself** when told a place is closed or full, to the one that fits best, and says which (§5.2), rather than asking.
10. **Alternatives are no offline-pack stops** (§3.6).
11. **Screens:** Other places in an item's details and a count on the Itinerary's row; nothing on Driving, the conversation or the arrival
    card; an alternative's piece not shown in the list (§4).
12. **No cap in the format,** and up to five in the skill, pending Open question 1 (§2.3).
13. **An alternative requires only `title`,** as a plan item does, and its schema stays open (§2.4).
14. **A piece per alternative where worth it,** by a stop's rules (§5.1).
15. **A lessons entry** for the arrival's spent rule (proposed wording in "Every place the change must reach").

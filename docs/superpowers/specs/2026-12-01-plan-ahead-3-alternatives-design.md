# Plan ahead, part 3: alternatives

Revised 2026-12-01 from its spec check (docs/progress/plan-ahead.md, Part 3).

A builder's guide to plan ahead's part 3: a meal or a stop keeps other places, each with a line on why and the hours Shiori checked, dated;
one tap swaps one in, offline too, and annai's arrival, its piece, the directions and the day's reminders follow the new place. Places and
items in the examples are made up.

A file:line reference is a fact read in the code for this spec on 2026-12-01 at the tree of 4bea1e405 ("checked"; the revision's at 276e2cdf0,
whose src/ is the same); **(my reading)** marks an inference. "Part 1" is docs/superpowers/specs/2026-11-30-plan-ahead-design.md (released
e0cb4cbae), "part 2" docs/superpowers/specs/2026-11-30-plan-ahead-2-moments-design.md (released dcb8ed2ba), "Spec"
docs/superpowers/specs/2026-10-15-annai-design.md, "the draft" the design note of 2026-11-29 the user answered (kept on the build machine, not in
the repo), "the check" its spec check (Opus and Haiku, 2026-12-01). Written 2026-12-01 from 11:07 PST by an Opus xhigh agent, read-only, from the
main session's brief.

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

"A few" is the draft's word; the user's own is "plenty" (point 4, above). The number is Open question 1, not settled here (§2.3). The swap
writes the item whole rather than as a merge patch (§3.1, Call 16); Undo: §3.2.

## In short

- **Three optional fields on a plan item: `alternatives`,** a list of other places, each the *where and what* of a plan item: `title` and
  `place` (required), `why`, `hours` (`{ text, checked }`, the date she checked them where the trip is), and optionally its own `piece` and
  `notes`; **and `why` and `hours` on the item itself,** which a swap moves. No cap in the format.
- **Which items:** a meal, and any other stop where they spend time ("food or other stuff"), with a place, `fixed: false` and no booking;
  never a spot, a stay, a flight, train or ride. The skill writes them; the screens and the swap need no guard.
- **How many:** up to five per item, fewer where fewer are worth going to (recommended; Open question 1).
- **The swap** is one pure function, used by the tap and by Shiori: the chosen alternative's where-and-what fields replace the item's, each
  whole (removed where it has none), and the item's own go into the list where the chosen one was; the item is written whole in the file's
  lock. A second tap on the old place gives back the same values. Its time, kind, `fixed`, priority, booking and id stay. The tap names the
  entry it drew by its content (the first entry of the same value, wherever the list now has it) and is refused only when none reads the
  same; her tool names a title or a place's name and is refused when none or two match.
- **One rule in live mode makes everything follow:** an item's arrival is spent only for the place it was made at. After a swap made at a
  closed place, arriving at the new one says its piece (or wakes her online, or says annai's arrival line offline), and part 2's end comes
  there. A place reached only after the item's planned end gets no arrival, as any stop: no piece there (draft 1). The watches are worked
  out from the plan on every plan file change. The arrival's count of time inside (its second way to arrive) is the time annai has seen them
  inside the place's circle, across silences of up to 10 minutes: it starts over at a new fix that isn't inside the circle (or is too inaccurate to place inside it), at the first fix
  after more than 10 minutes with none or after none at all (a page start, GPS switched off and on), and at a plan load when the item's place
  changed, the watch is new or the trip in play changed, each time from the next new fix inside; a place given by hand stands as where they are until a GPS fix (a page start or GPS switched off drops it, as any fix); it holds nothing of the item's time (the 5 minutes count from the later of the first fix inside and the window's opening), so a change
  elsewhere in the plan, or of the item's time, keeps it (§3.3).
- **On the screens:** an item's details gain "Other places" (each with why, dated hours, its piece's first sentence, Open in Maps and **Go
  here instead**) and show the item's own why and hours; an Itinerary row says "3 other places". Nothing new on Driving, the conversation or
  the cards.
- **Shiori swaps with a new tool, `swap_place(path, to)`,** over the same function (asked aloud or typed, or told the place is closed or
  full: Open question 2); her core instructions' line on a picked place gains one sentence pointing to it. Koe asks Kokoro, as for any
  bigger change. A swap made by tap is told to no one: she meets it where she reads the plan.
- **Undo:** the traveller's is the swap back. After hers, the row's Undo chip takes back all her writes on the item since the traveller's
  last, the evening's prepare included (draft 5: making it stop at the swap needs a mark in the file's history).
- **Offline the same:** the swap is a local file write; directions are Maps links; the new place's piece is in the file. Alternatives are no
  offline-pack stops.
- **Her context:** one tool's definition and one sentence of her core instructions. Koe's: nothing.

---

## 1. What the traveller sees

The evening before, on Wi-Fi, they say "prepare tomorrow". Besides the spots and pieces of part 1, Shiori keeps four other places for lunch
at Cliffside Diner and three for the afternoon's walk at Gull Point, checks each one's hours for Friday online, and says so in a sentence. In the
Itinerary, lunch's row says "4 other places". Its details show Cliffside's own line on why and "Hours · 11:30–15:00, closed
Wednesdays · checked Thu, Apr 1", then **Other places**: Harbour Grill ("Fish soup and a terrace over the harbour; 2 km on"), its hours checked
the same day, the first sentence of what annai would say there, Open in Maps, Go here instead; and the others.

On the day, at 12:05 annai says Cliffside's piece as they pull in. It is full. With no signal, they open the Itinerary (one tap from the
conversation), lunch, and tap **Go here instead** under Harbour Grill. A toast: "Harbour Grill is the plan now. Cliffside Diner is under
Other places." The Itinerary, Driving's strip and its maps card now go to Harbour Grill. Four minutes later, parked at the harbour, annai
says Harbour Grill's piece, word for word, with no model. At 13:00, still there, annai says part 2's line: "Lunch at Harbour Grill: its
planned time is over. Next on the itinerary: Gull Point at 14:30 …". Tapping Go here instead under Cliffside Diner would have put lunch
back as it was, value for value.

With a connection they could also have told Shiori "Cliffside is full": she reads lunch's other places, switches to the one that fits best,
and says which in a sentence (Open question 2; the recommended form). Go here instead under Cliffside Diner switches back; the row's "Changed
by Shiori · Undo" would also take back her evening's prepare of lunch (§3.2, draft 5).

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

- **`alternatives`**: a list of objects, each with the fields of a plan item that say *where and what*: `title` and `place` (required),
  `why`, `hours`, `piece`, `notes`. That set is one list in core, `PLACE_FIELDS` in src/core/plan.js, read by the schema and by the swap
  (RULES #10). Everything else of the item (`id`, `kind`, `fixed`, `priority`, `start`, `end`, and `booking`, which the skill never pairs with
  alternatives: §2.2) stays.
- **`why`**: one line, in the traveller's language, as Shiori wrote it: why this place is worth going to.
- **`hours`**: `{ "text": …, "checked": "YYYY-MM-DD" }`: the opening hours she found, as she found them, in the traveller's language, and the
  day she checked them, as a date where the trip is (the item's `start.tz`), the day the traveller would read on a calendar there. Both
  required inside `hours`. Never said by annai (no reader puts it in a piece or a line) and never in a piece (part 1's skill already bars
  hours from pieces).
- **On the item too:** `why` and `hours` are allowed on the item itself, because they are what a swap moves onto it: after a swap the item
  shows the new place's line on why and its dated hours. The skill writes them for the item's own place when it writes alternatives (§5.1),
  so the list compares like with like.
- **Why this shape** (each a lessons line, §2.6): a swap that exchanges the same named fields, each whole, both ways is its own inverse and
  needs no special case; the hours and their date are one reading with its stamp, moved whole, so a swap never makes old hours look new; the
  date sits on each place, where the traveller decides.

### 2.2 Which items carry them

A **meal, and any other stop where they will spend time** (a sight, a walk, a beach: the user's "food or other stuff"), with a place, `fixed:
false` and no booking. **Not** a spot (passed on the road, not stopped at: nothing there is closed or full), a stay (`lodging`), a flight,
train, ferry, bus or coach (booked and fixed), a booked item (a commitment), a fixed one (a fixed meal is a reservation in all but name), or
an item with no place (there is nothing to swap).

This is the skill's rule (§5.1), not the code's. The details screen shows whatever alternatives an item has, and the swap works on any item
with a place. `booking` is not a place field: on a booked item it would stay through a swap, pointing at the old place, a state the skill
rules out by giving booked items no alternatives. It stays as it is: a known limitation, docs/limitations.md, "A booked meal switched to one of its other places keeps its booking at the first place" (chief's decision C888, 2026-12-16).
(Corrected 2026-12-16: the state can happen. The skill gives booked items no other places, but a traveller's direct ask can (the real check
of 2026-12-16: asked for backup places for a booked dinner, she added two, 2 of 2 runs), and a swap then leaves the booking at the first
place; switching back restores the item. No code changed for this.)

### 2.3 How many (Open question 1)

"A few" (the draft) against "plenty" (the user's own word). **Recommended: up to five per item, fewer where fewer are worth going to; no cap
in the format** (RULES #11: no cap until a real need; `piece` has none either). The number lives in one line of the skill, so another answer is
a one-line change. What it rests on, each labelled:

- Offline, the stored list is all the traveller can choose from: the offline pack holds food places by name and position only, with no hours
  (src/core/pack/osm.js `osmRow`, per the inventory), and no screen lists them; a model reads them only online.
- A plan fails in a few ways (closed, full, not what they want now, weather for an outdoor stop): one fallback covers "closed", and a choice of
  kind needs more (**my judgement**, not measured).
- Each alternative costs her one hours look-up that evening, about $0.01 to $0.04 warm a step (part 2 §3.5's arithmetic); look-ups can run side
  by side in one step **(my reading)**. A day of four such items is up to twenty look-ups at five, which part 4's job runs in one turn of the traveller's
  with no step limit of annai's (Spec §6.6; since U282 no turn has one). The real check (Tests) counts steps, look-ups, time and cost per day at five, and how many she
  actually keeps per item, so the number can be set from a measurement, not this guess.
- Each alternative is about five lines on the details screen (name, why, hours, its piece's first sentence, buttons): five are a little over
  one phone screen **(my reading)**.

### 2.4 The schema

In `PLAN_ITEM_SCHEMA` (src/plugins/core-schemas/schemas.js:44-61, checked), the properties' schemas reused, not copied:

```js
why: { type: 'string', pattern: '\\S' },
hours: { type: 'object', required: ['text', 'checked'], properties: { text: { type: 'string', pattern: '\\S' }, checked: { type: 'string', format: 'date' } } },
alternatives: { type: 'array', items: { type: 'object', required: ['title', 'place'], properties: /* PLAN_ITEM_SCHEMA's own, picked by PLACE_FIELDS */ } },
```

- The validator takes `format: 'date'` and `pattern` (src/core/schema.js:39-41, checked), and every write and patch of a plan item is checked
  (src/core/workspace.js:308-315, checked), so a bad `checked` or a whitespace `why` is refused at her `patch`, as any bad field.
- An alternative requires `title` and `place`, so a swap never takes the item's place away (its directions need a place's name; the offline
  pack's stop for it, once it is swapped in, needs its point, as for any item). The item's own fields, which a swap writes into the list, meet
  that rule when the item has a place; an item with none and alternatives, which the skill never writes, can't be swapped: the write is
  refused by the schema and told as any write's error. The point (lat and lng), which the arrival and the end need, is the skill's to ask for
  and the real check's to count, not the format's: a place with a name only is accepted, as for any item, and swapped in it has no arrival and
  no end line, so its piece comes at the item's start (`pieceMoment`'s 'start', as for an item with no place, or a place with no lat and lng).
  Swapped in before the item's start, or less than 2 minutes after it, it is said then, with the page on screen as any piece; swapped in 2 minutes
  or more after it, never by itself: it is found 2 minutes late or more, which is made and logged, not said (part 1, §6.1). Nor after the start when
  the first place had only a name too: the item's start watch (one for the item) already fired for it. It waits in the item's details, with Say it
  (part 1's limit (a)). That is a known limitation, asked as Q-BP 9 (docs/progress.md; written at the merge), and the tool's description says both
  (§5.4). The skill gives every other place coordinates.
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
  alternatives in its view, so Koe gets no swap tool; the tool re-reads the item and names the titles it found when the one asked isn't there,
  or when two share it.
- "A step that returns later names the object it started for, not its key" (LESSONS; docs/lessons.md 2026-11-18, an answer checked against
  what is stored where it acts): the screen's tap names the entry it drew by its content, not its index, and the swap re-reads the item inside
  the file's lock (`ws.update`, src/core/workspace.js:146-155, checked) and finds that entry in the list stored there, refusing only when none
  reads the same.
- "When fixes keep finding another disagreement between two code paths that answer one question, remove one path": one swap function.
- docs/lessons.md, 2026-11-06 ("A change the model made for the user shows where they look, with Undo"): her swap shows on the Itinerary with
  its Undo chip, as any write of hers (src/ui/screens/plan.js:288-310, checked); what that chip takes back after her swap: §3.2, draft 5.
- "Never quote words for a model to say" and docs/lessons.md 2026-11-14: the skill texts describe what to write; the tool's words are English.
- A format's list of kinds (LESSONS; docs/lessons.md 2026-11-17): no new kind; "meal" and the stop kinds already read through `KINDS`.

A lessons entry is owed for the arrival's spent rule (§3.3): see "Every place the change must reach".

## 3. The swap

### 3.1 What one tap writes

One pure function in src/core/plan.js, `swapped(item, k)`, gives the new item. Not a merge patch: `mergePatch` merges an object value into
the stored one key by key (src/core/patch.js:27, checked), so the old place's `address` (or, from an alternative without them, its lat and
lng) would stay on the new place, and swapping back would not give the same values (the check's B1).

| Field | Becomes |
|---|---|
| each of `PLACE_FIELDS` (`title`, `place`, `why`, `hours`, `piece`, `notes`) | the chosen alternative's value, whole, or removed where it has none |
| `alternatives` | the same list, with the item's own `PLACE_FIELDS` (those it has) as one entry at index `k`, where the chosen one was |
| `id`, `kind`, `fixed`, `priority`, `start`, `end`, `booking`, and any field annai doesn't know | unchanged |

- **Its own inverse:** `swapped(swapped(x, k), k)` has the same values as `x`, field for field and in the list's order (a test pins it for
  every `k`, by deep equality: a key removed and added back may sit elsewhere in the text, so "the same" means the same values, not bytes).
- **`swapPlace(ws, scope, path, pick, opts)`**, beside it, does the write: in `ws.update` (the file's lock: what is stored is read, then the new
  item written, src/core/workspace.js:146-155, checked) it finds the entry and writes `swapped(item, k)` with `opts.author`. `pick` is one of
  two, and a refusal writes nothing:
  - the tap's `{ entry }`, the entry as the screen drew it, **found by what it holds** (it was first found by its index and text): the first entry
    of the stored list with the same value, key order aside (`eq`, src/core/bookings.js, exported for it), wherever the list now has it, else
    `not-among` (that place changed or went since the screen was drawn). By index and text it would have refused a place still listed when
    another write added or took away an entry before it, or only wrote its keys in another order, and said it was gone;
  - her tool's `{ to }`: `findAlternative(list, to)` gives every index whose title or place's name equals `to`, ignoring case and runs of
    spaces. None: `not-among`; more than one: `ambiguous`. Both carry the list's titles and places' names, for her answer.

  The schema check runs on the write as on any.
- `alternativesOf(item)` reads the list for every reader: an array's entries that are objects with a title; anything else reads as none.
- **Notes move with the place.** A plan item's notes are mostly about its place (the plan-a-trip skill's own example: "Window table if they
  have one.", skills/plan-a-trip/SKILL.md, checked), and annai says them after the piece on arriving (src/core/live/plan-watches.js:200-201,
  checked): left on the item, the old place's parking or table notes would be said at the new one. A note about the slot ("keep it short")
  moves too: into the list with the old place, where Other places doesn't show it, and back only with that place. One rule for notes is the
  simple one; the README's line says a note goes with its place.

### 3.2 Undo

- **The traveller's swap:** tapping Go here instead under the old place, now in the list where the chosen one was, gives back the same
  values (§3.1). Every write also stays in the file's history, which Change it opens (src/ui/screens/file.js:240-256, Restore per version,
  checked). The Itinerary's Undo chip is for Shiori's changes only (`beforeShiori`, src/core/plan.js, checked), so a swap by tap shows
  none, as any change by the traveller; the toast names where the old place went.
- **Shiori's swap** is a write of hers: the row shows "Changed by Shiori · Undo", or "Added by Shiori · Undo" on an item she added. That
  chip brings back the version from before *all* her writes on the file in a row, or, when that run began by adding the file, offers to remove
  it (`beforeShiori`; src/ui/screens/plan.js:288-310, checked). On a prepared day her evening's prepare is in that run, so the chip takes back
  the piece, why, hours and other places with the swap, or offers to remove lunch. Change it's history still holds every version. The exact
  way back from her swap is Go here instead under the old place; her tool's answer names where the old place went (§5.4).
- **Why the chip isn't made to stop at her swap** (found for this revision): her run ends only at another author's write. The history
  entries carry `seq`, `ts`, `actor`, `type`, `old`, `new` and `was` (`histories`, src/core/workspace.js:268-279, checked), and the log entry
  under them `path`, `old`, `new`, `size`, `type` and `handoverOf`'s marks (`handover`, `moved`, `undo`, `with`, `name`:
  src/core/workspace.js:380-397, 423-425, checked); none tells a swap from her other writes. The smallest fix is a `swap` mark on her swap's
  log entry, passed on by `histories`, at which `beforeShiori` ends her run: about six lines over workspace.js, plan.js and `swapPlace`, but a
  new field in every trip's log, its backups and shares (the archive's event schema is open, src/core/archive.js:160-164, checked, so an older
  annai takes it): a stored format's change (RULES, "APIs"). Telling a swap from the content instead (a version that is `swapped` of the one
  before) needs a read of a past version, which the workspace offers only through `restore`. So it is draft 5, written as a Deferred entry for
  every write of hers on a prepared item (the main session's call: on main the same since part 1).

### 3.3 What a swap resets and keeps

The watches are worked out from the plan on every plan file change (src/core/live/live.js:1220-1222, `#changed` → `#loadPlan`, checked) and
never stored; what has fired is kept per watch id (`plan:<file name>:<event>`, src/core/live/plan-watches.js:153, and 160 for a piece's watch, checked) in live mode's
memory and in the log's `trigger.fired` entries, recalled at a start (live.js:1291-1302, checked). A swap keeps the item's file, so it keeps
every watch id.

**The one change: an arrival is spent for the place it was made at.** `#spent` (live.js, checked) today binds leave, late and coming-up to
the item's time (`forAt`, checked); its comment says an item moved later gets them again. It gains: an `arrived` watch is spent only when its
last firing's `place` has the watch's place's lat, lng **and name** (one item's two other places, two stalls in one hall, have one point, and
the second's arrival would never come). The data is there: an arrival's firing carries the item's place (`place: w.place` in `CHECK.arrived`, plan-watches.js, checked),
`#made` logs it and keeps it (live.js, checked), and a start recalls it (live.js, checked). An older firing with no `place` stays spent. A new
arrival replaces the last firing, so the newest place counts, also after a restart (the log is read in order of its entries: `listEvents` by
type, src/core/store-idb.js, checked).

Why exact coordinates and name, not "within the arrival circle": in a town the alternatives are often within the 300 m circle of each other; a
circle would leave the new place's arrival spent and its piece unsaid. With them, a swap to a place inside the circle where they already stand
fires its arrival at the next look (they are inside it, and have been stopped there; the current stop is the traveller's own state, not the
watch's, and a plan change does not reset it: `m.stop` in `CHECK.arrived`, plan-watches.js, checked; a test pins it), so its piece is said as they
choose it; that is "where they are now". The cost is a
moved or renamed place: an item whose coordinates Shiori corrects, or whose place she renames, after its arrival arrives again (Known-limitation
draft 2).

**The time inside is the time annai has seen them inside the item's place,** across silences of up to 10 minutes (the rule whole is below). The arrival's memory (`mem.since`, how long they have been inside the
circle, a second way to arrive) was the watch's, kept by its id across every plan change, though the watch itself is worked out anew at each one (the
first paragraph). So it carried over a swap: a car that sat at the first place from 11:58, a few minutes later driving past the second one 150 m
on, was told it had arrived, with its piece aloud, at the swap's look, by the five minutes (`ARRIVE_INSIDE_MIN`) it had spent inside the circle
at the first. And it stood through a stretch when the arrival was spent (the checks skip a spent watch, so nothing cleared it), so a count left
from an earlier visit would make a car that drives back through the place "arrived" at a rename, a swap to the other stall at the same point, or
a swap back and forth. All of it needs one thing: a count that outlives a change of the place it counted for. A place can change, and a spent
arrival can come back, only at a plan load (`#loadPlan`), so **at a plan load a one-time watch starts with no memory when its place (lat, lng and
name) differs from the same watch's in the plan loaded before, or the watch is new, or the trip in play changed**. "The same place" is one helper,
`samePlace`, read by this and by `#spent`. Then no count survives a change of place, and so none survives a stretch when the arrival was spent
either: a spent arrival comes back at a plan load that changed its place or made the watch anew, and both start the count over. The time-inside
count (`mem.since`) stores no place. A change elsewhere in the plan (another item, a note, a booking, trip.json) keeps the count, so a
walk-in arrival comes on time whatever else is written meanwhile (tests below). The first way to arrive, a stop there (`m.stop`), is the
traveller's own and carries over a plan change within one trip (the test above; a change of the trip in play clears it, `#loadPlan`);
`linger`, the one plan watch that repeats, keeps where it first found them (a test pins it).

**The count holds nothing of the item's time, and holds only while annai knows where they are** (design check 2, 2026-12-02). A count is one start
time, and "now minus the start" claims every minute in between, seen or not; each finding in it after the first design check needed a count
that claimed time annai hadn't seen. Re-review 4: a walk-in cut short by the window's close (inside from 12:57, never stopped, lunch ending at
13:00) kept its 3 minutes through a move of lunch to the evening at the same place, so a drive past the diner as the moved window opened was
told as an arrival, its piece aloud, and the evening's real visit then got none (main did the same before part 3; on this branch round 3's
every-load restart had hidden it). Round 5 started the count over at a fix outside the window; re-review 5 found every stretch with no fix
left (annai on screen with the GPS silent, GPS switched off and on, or annai away with no fix in the catch-up's 15 seconds), and a move of
lunch off them and back (Undo) as they walked round restarting their walk-in. So, in `CHECK.arrived`:
- **The first fix after annai had lost them starts the count over.** Lost is the notion live mode already has: no position that still says
  where they are, that is none at all (a page start; switching GPS off drops it) or a last fix more than 10 minutes old (`FRESH_MS`, §8; a place
  given by hand never ages). `#onFix` tells the check (`lost` on the Moment), through one `fresh` that `#moment` reads too.
- **The window is read where the count is read.** It gates the arrival (`inPlace`), and the 5 minutes count from the later of the first fix
  inside and its opening (`insideSince`, read by `CHECK.arrived` and `NEXT.arrived`): someone walking there since before the window opens is arrived 5 minutes after it opens (at the opening itself when they have stopped there 2 minutes or more by then; either only while their last fix still stands), and a car creeping through the circle as it opens is not. Nothing clears the count at a change of the item's time, so a move leaves
  nothing stale: "push lunch to 12:30" as they walk round keeps their count, and so does a move off them and back. Not a compare of the item's
  times at the plan load either: that would start a walk-in over when its own time is nudged as they walk in, the cost round 4 removed.

A look with no new fix (the clock's, a plan load's, a catch-up's first) touches nothing: a minute away keeps the count, and so do 8 minutes
away (under `FRESH_MS`; tests pin both).

So an item is arrived at, inside its arrival window (`inPlace`: from 3 hours before the start to the end, or 3 hours after the start when it
has none; a stay with no end of its own, to its lodging booking's check-out when that is after the item's start,
else 3 hours after the start too, plan-watches.js:193-196), in three ways, as Q-BK 2's text told the user: **stopped** within the circle 2
minutes (`m.stop`); **inside it 5 minutes** by the time inside; or **on coming back to annai** after 2 minutes or more away, at the first fix
back when it is inside and comes within the catch-up's 15 seconds (the gap rule, §11.4 of the main spec).

**The time inside, whole:** it holds across a silence of up to 10 minutes, as a GPS fix stands for `FRESH_MS`. It starts over at a new fix outside
the circle or too inaccurate to place inside it (`inside`'s accuracy test); at the first fix after more than 10 minutes with none (exactly 10
keeps it); at the first fix after none at all (a page start, or annai's GPS switched off and on, at any length); and at a plan load that
changes the watch's place, makes the watch new or changes the trip in play (another trip, a trip archived and back, a new conversation opened
outside the trip's dates, or the trip's dates ending and something else taking the play). After a restart it starts at the next new fix
inside (the first fix back itself, when that is inside). A place the traveller gives by hand (a tap under Driving's "Where are you?", offered only while GPS is refused or unavailable) stands as
where they are until a GPS fix replaces it (a page start or GPS switched off drops it, as any fix), so no gap after it restarts the count. The 5 minutes count from the later of the first fix inside and the
window's opening. A change elsewhere in the plan, or of the item's own time, keeps it.

**Its cost is a known limitation** (docs/limitations.md, "A walk-in annai lost track of starts its arrival over, and gets none if they leave within minutes"; chief's C402: annai can't know they stayed through a stretch it didn't see). With annai on screen and the GPS silent, a walk-in still arrives at its 5 minutes, or at a 2-minute stop, while its last fix inside still stands (10 minutes): the clock looks (someone already inside as the window opens is arrived there only while their last fix inside still stands, by a stop of 2 minutes or more (at the opening, when they had stopped 2 minutes or more before it) or at their 5 minutes from it; with no fix for more than 10 minutes by then, nothing comes until the first fix back, as in fix round 5: a GPS fix older than 10 minutes places no one). The cost is a
walk-in not yet 5 minutes old when annai last had them, after more than 10 minutes with no fix where the gap rule doesn't arrive them (no first fix back inside within 15 seconds of annai coming back after 2 minutes or more away), or after GPS switched off and on at any length: it starts over at the first
fix back, so a real stay is arrived 2 minutes after their stop began (a stop annai kept through the silence counts too), or 5 minutes after that fix while they walk about, where before
round 6 the count from before stood; if they leave the circle within those minutes without a 2-minute stop, or the item's window ends inside
them, no arrival comes (the edge the 5 minutes always had). After any silence (annai off screen, or on screen with the GPS silent), a first fix back inside the circle, within 100 m (or its accuracy, when that is more) of a stop of 2 minutes or more inside it, still arrives them at that fix (the stop, which annai keeps through any silence while GPS stays on, not across a page start; switching GPS off drops it too), and a first fix back inside within 15 seconds of coming back after 2 minutes or more away still arrives them at once (the gap rule, unchanged).

**What stays, by design, as on main:** after more than 10 minutes with no fix, or GPS switched off and on, a drive past the place is not
arrived by its time inside; coming back to annai after it was away, it can still be arrived by the gap rule (a first fix inside within 15
seconds of coming back after 2 minutes or more away) and by the stop's bridging (the first fix back within 100 m of where they last stopped, or its accuracy when that is more, keeps that stop through any silence while GPS stays on, off screen too; a page start drops it: the evidence the stop exists to read; `linger` and Shiori's own arrived watch need it across time away; the
main session's call, Not an issue). Within 10 minutes the time inside holds: a fix 10 minutes old or less is the count holding across a short
silence, not a way past it, so a drive past within 10 minutes of a walk-in there, with no fix between, can be arrived by its time inside, as
on main (8 minutes away: a test pins it). So the words say a drive past "is not arrived by its time inside" after more than 10 minutes with no
fix, not "is not told it arrived".

**A place reached after the item's planned end gets no arrival,** swapped in or not: the arrival window ends at the item's end, or 3 hours
after its start when it has none (a stay with no end of its own: its lodging booking's check-out when that is after its start; `inPlace`, plan-watches.js, checked), as for any stop, and part 3 doesn't widen it (a window kept open for a swapped item would be state live
mode doesn't have). So its piece isn't said there; it waits in the item's details, with Say it. Part 2's end line there follows the end's own
gate (`CHECK.ended`, plan-watches.js; the part 2 spec's §2.1): since the user's U195 (2026-12-01) annai's line needs no arrival, so it comes at a
fix of now inside the new place within the hour after the end (by car about a minute after parking), whenever they switched (the hour: chief's decision C366; once per item, as every end). While annai counts them as moving fast, the line waits: a drive past at speed gets nothing once annai has counted the drive (half a minute at 18 km/h or more), and a red light, a slowdown of under a minute, or driving on at 11 to 18 km/h doesn't end that count; but before annai has counted a drive (its first half minute, a drive that never reaches 18 km/h for half a minute, or annai or GPS coming on mid-drive when annai last read them not moving fast, had no reading, or last read them over 5 minutes before), or at a stop, or stop-and-go that doesn't get back to 18 km/h, of more than about a minute, inside the place's 300 m circle in the hour after its end, the line can come mid-drive. (the sensor's exact rule, and the line when GPS dies inside the circle, chief's C500: the part 2 spec's §2.1) Shiori's add-on comes with it there when 45 minutes or more are free or
nothing more is planned today (the time rule: U192), arrived or not (the user's U245, 2026-12-05), at a place with no piece, or at one whose piece annai never gave there: the item's last arrival not made there, switched or not, and so also after a switch made at the first place once its arrival was made (chief's decision C475, 2026-12-05; its four rare edges, a known limitation, C485: the part 2 spec's §2.1; the end reads the arrival's own place, as the spent rule does, where off plan reads any arrival of the item: below). As it follows the line, mid-drive too (the main session's reading, chief's decision C476, 2026-12-05). Known-limitation draft 1.

| What | After a swap |
|---|---|
| `arrived`, with a piece or none | spent only for the place it was made at (its lat, lng and name); its time-inside count starts over when that place changes (and at a new watch, a change of the trip in play, a fix that isn't inside the circle, or the first fix after annai had lost them: above), not at a change elsewhere in the plan or of the item's time. Arriving at the new place before the item's planned end (3 hours after its start when it has none; a stay with none, its lodging booking's check-out when that is after its start) makes it again, which says the new piece as written (part 1), or online brings her arrival wake ("what to order", part 2's on-the-day), or offline annai's arrival line; after the end, none (above) |
| `ended` (part 2) | spent if made (once). If not, it comes at the new place on a fix of now inside it after the end, its arrival made or not (U195); the line waits while annai counts them as moving fast (when it can still come mid-drive, and the sensor's exact rule: the part 2 spec's §2.1). Her add-on comes with it, with time to fill, arrived or not (U245), at a place with no piece, or with one when the item's last arrival was not made there (C475; above, and draft 1; its four rare edges: the part 2 spec's §2.1, a known limitation, C485) |
| `off-plan` | spent if made; its gate reads any arrival of the item too (`CHECK['off-plan']`), so a swap made at the first place wakes nobody "off plan" on the way to the second |
| `leave`, `late`, `coming-up` | fixed items only, which carry no alternatives (§2.2); bound to the time as today |
| the next item's leave reminder | with no fix, counts from the new place (`prev`, plan-watches.js:209, checked) |
| `linger` | the new place is a plan place |
| Driving's strip, its maps card, the Itinerary's legs | worked out from the item: the new place |
| her own watches (`watch_set`) | unchanged: hers, not the plan's |
| "Not heard" (part 1) | read by the item's path (`heardPieces`, src/core/plan.js, checked): a piece heard at the first place counts for the item (Known-limitation draft 3) |
| the trip's recap | reads the item as it stands; "visited" is any arrival of the item (src/core/after/journey.js:147, checked): a lunch switched at the first place's door and eaten at the second reads right, and one switched and then never reached reads as visited under the new place's name (Replay's stamps say where each arrival was) |
| Replay's stamps | one per place a day (`stampsOf`, src/core/after/stamps.js, checked: by the place's name and the day), the first arrival there that day, each named by the place it was made at: the first place's and the second's; a return to the first place the same day, after a swap, earns no second stamp |

A swap before any arrival of the item resets nothing that was spent: nothing of it is yet (its time-inside count starts over, as at any change
of its place).

`m.fired` stays "any firing" (live.js:1397, checked): reading it per place would wake her "off plan" for a choice they just made, and would
take part 2's end from someone who came back on screen at the new place after its arrival window closed **(my reading)**.

**Part 1's Deferred entry "A piece said again once when its item gains or loses a place"** (docs/limitations.md) planned its own change
"right after part 2": a piece's said state read by its path. Part 3 does not take it in. Read by path alone, a swapped-in place's piece would
read as said and never come, which undoes this section. Under part 3's rule, giving a meal or a stop a place or moving its place already says
its piece on arriving there, by design (a spot's `near` stays spent once fired, so a spot whose pin moves is not said again); what stays of the
entry is an item losing its place, and a spot becoming a stop or a stop a spot at the same place. Its fix, when made, keys a piece's said state by
the item's path and its place (coordinates, or none), not its path alone. It stays Deferred, narrowed so (the main session's call, 2026-12-01,
from this spec's former Open question 2). The entry's text changes with part 3's merge ("Moving it in time keeps it said; a meal's or a
stop's piece is said again on arriving at the other place it is moved to", which is draft 2's, not this entry's).

### 3.4 What the traveller sees after it

- The details screen draws again: the new place's title, place, why, hours, piece (with Say it, part 1) and notes; the old place first where
  the chosen one was in Other places.
- A toast: "{new place's name} is the plan now. {old place's name} is under Other places." (toasts have no actions: src/ui/notices.js:282-287,
  checked). The places' names, not the titles: titles can repeat (an item titled "Lunch" gets alternatives titled "Lunch"), and every entry
  has a place (§2.4).
- The Itinerary, Driving's strip and maps card, and Koe's next view show the new place (they read the plan file). Nothing is said, and no
  line is written in the conversation.

### 3.5 What Shiori and Koe learn of it, and when

- **A swap by tap is told to no one.** It is a file write by the traveller, as the Itinerary's Undo chip and Change it are today, which tell
  her nothing either. She meets it where she reads the plan: Koe · Chat's view, made at every turn (src/core/agent/halves.js:1381-1387,
  src/core/koe/context.js:31-73, checked: today's and tomorrow's rows with their places); her own block's "next in the plan", which holds coming
  items only (src/core/agent/context.js:182, `x.at >= now`, checked), so not an item already begun (the Deferred entry on that list, widened:
  proposed after the drafts); the new place's arrival wake or its piece's line in her transcript ("the piece you wrote ahead for "Lunch at
  Harbour Grill""); and any `read` of the item. A live session reads the trip's view when it opens (halves.js:830, checked), so one open during
  the swap has the old place until it closes (Known-limitation draft 4). Why not tell her: a line or a wake for it is a new log type read by
  every half (transcript.js, Koe's transcript, Live's session line) for a moment her next look at the plan settles, and a wake that ends in
  sleep is what the user asked to avoid (2026-11-16).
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
  old place's fields copied in, which a model gets wrong and pays output for; and two code paths for one swap can disagree (the lessons above). (Since place-change-next, 2026-12-08, her `patch` of a plan item that
  makes its place another place or takes it away takes off the old place's why, hours, piece and other places that the patch doesn't give,
  and its place stands as the patch gave it, none of the old address and point beside the new name: `withNewPlace`, run by her patch tool's
  guard. A whole write (her write and edit, the traveller's Change it, a calendar import, the swap) is stored as written; her write and edit
  say in their result what in them is still the old place's (docs/limitations.md, "A place changed in an item's text keeps …").)
- **Koe asks Kokoro.** Koe's light changes are one flexible item's start, end, notes or priority, or one new flexible item with no piece
  (src/core/koe/tools.js:30-46, checked); a patch of a place or a title is "a bigger change", and Koe has no `swap_place` (its tools are a fixed
  list, tools.js:5, checked). Why not give it Koe: Koe's view holds no alternatives, so it would read the file first or guess a title (the
  2026-11-13 lesson); Kokoro swaps a few seconds later.
- **Koe writes no alternatives:** `lightChange` refuses a new flexible item that carries `alternatives` as it refuses one with a `piece`
  (`lightChange` in src/core/koe/tools.js, checked: one condition more), since an alternative may carry a piece, and only Shiori writes pieces
  (part 1 §2).
- **Koe moves no item whose other places carry a piece:** part 1 refuses Koe's move of an item's start or end when the item
  has a piece, since the words were written for the time; a swap brings an other place's piece in, written for that time too ("get there before
  noon, the terrace fills up", said at 13:10), so the same guard reads the item's own piece or any of its other places' (`alternativesOf`).
  Its notes and priority stay light.

## 4. On the screens

### 4.1 An item's details (src/ui/screens/item.js)

- **The item's own why and hours,** after its facts (item.js:41-51, checked), drawn by the same helper as each alternative's: the why as her
  words (marked with her words' language, `wording(app, true)`, as the piece is: item.js:77-110, checked), then "Hours · {her text} · checked
  {date}", the date by `day(checked, true)` (src/core/intl.js:174, checked), the screens' own short day. No hours stored: no line (there is no "checked and
  none" state to tell apart from "not checked").
- **Other places**, a section after "What Shiori says here" (item.js:53, checked), only when `alternativesOf(item)` has entries. Each: its
  title, its place's name, its why, its hours line, its piece's first sentence (part 1's `brief`, src/ui/format.js:468, checked, as the
  Itinerary's row shows the item's: plan.js `pieceLine`, :272-282, checked), marked as her words, then **Go here instead** and Open in Maps
  (`mapsUrl(place, platform())`, src/ui/cards.js:14, checked). Why the first sentence: "preview it" (point 4) without swapping it in and back;
  the whole piece is read once swapped in. No new string.
- **Go here instead** calls `swapPlace(ctx.ws, id, path, { entry }, { author: 'user' })` with the entry as drawn, then the toast and `ctx.render()`.
  `not-among` (that place changed or went since the screen was drawn, two causes with one toast): "That place has changed or isn't among this
  item's other places any more, so nothing was switched." (nothing is written; said, as "That place has changed" alone can read as a success)
  and a redraw; the item deleted meanwhile (`NotFoundError`): the screen's own "This isn't on the itinerary" as the toast (no new string), the redraw
  saying it too; a storage or schema error: as a file write's error is told elsewhere (`explainStorageFull`, else `messageOf`).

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
| Other places | ほかの候補 | 备选地点 | 其他選擇 |
| Go here instead | こちらに変更 | 改去这里 | 改去這裡 |
| {0} is the plan now. {1} is under Other places. | {0}に変更しました。{1}は「ほかの候補」にあります。 | 已改为“{0}”，“{1}”已移到“备选地点”。 | 已改為「{0}」，「{1}」已移到「其他選擇」。 |
| Hours | 営業時間 | 营业时间 | 營業時間 |
| checked {0} | {0}時点 | 查询于{0} | 查詢於{0} |
| # other place / # other places | ほかの候補#か所 | 另有 # 个备选地点 | 還有 # 個選擇 |
| That place has changed or isn't among this item's other places any more, so nothing was switched. | この場所の情報が更新されたか、候補から外れたため、変更できませんでした。 | 这个地点已有变动，或已不在备选地点中，无法更换。 | 這個地點已有變動，或已不在清單中，無法更換。 |

Re-read 2026-12-02 by one fresh Opus agent reading all three languages (eight rows changed; the zh-Hant rows had been the zh-Hans ones converted, which zh-style.md rules out; "Other places" is a glossary row now). As the rule was: before merge a fresh reader of each language re-reads them as a Japanese or Chinese speaker would say them, not as a
translation (the user, 2026-11-14: the Japanese "feels like english translated to japanese not native"; the Chinese "show similar translated
vibes"). Her words in `why` and `hours.text` are in the traveller's language as she wrote them (the Languages section), as a piece's are.

## 5. The skill text, and the tool

English for her, describing what to write, quoting nothing for her to say (docs/lessons.md, 2026-11-14). Each is checked on a real model
before merge (Tests).

### 5.1 prepare-a-day (skills/prepare-a-day/SKILL.md)

- The description gains the alternatives: `"When the user asks you to prepare a day or a drive ahead (\"prepare tomorrow\"): spots along the
  way, other places for meals and stops, and the words annai says at each stop and spot by itself, with no model and no connection."`
- In the first paragraph, "A piece is said once: … giving its item a place, taking its place away, or turning a spot into a stop or a stop
  into a spot says it once more." becomes "… giving its item a place, moving or renaming a stop's place (swap_place too), or turning a spot into
  a stop says it once more, on arriving there (not when they switch to another place and back before reaching it); taking its place away
  says it at the item's start, and turning a stop into a spot, within about 1 km
  of it." Each case names its own moment: a spot's piece comes within about 1 km, an item with no place (or a place with no lat and lng, where no
  arrival can be seen) says its piece at its start, and a spot whose place moves or is renamed is not said again (`near` stays spent once fired,
  so the line says "a stop's"), and a switch from A to B and back to A before B was reached keeps A spent (the piece was heard at A).
- A new section after "Writing a piece":

```markdown
## Other places for a meal or a stop
On the day a place can be closed or full, or not what they want then: other places let them switch with one tap, with no connection.
- Only on items with a place, fixed false and no booking: not a spot, a stay, a flight, train, ferry, bus or coach.
- Up to five, fewer where fewer are worth going to: places you would be glad to send them to, open at the item's time that day as far as you can find, near the item's place or on the way, that differ from each other and from the plan (for a meal another kind of food, quick or sit-down; for a stop another viewpoint, a short walk or a beach near it; indoors when the plan is outdoors). Use nearby at the item's place (kinds sights for a stop), guide and web_search.
- For each, and for the item's own place: look up its opening hours now (web_search, or fetch its own page or listing), for the item's day of the week. Write what you found, short and in the user's language, with today's date where the trip is: "hours": { "text": "…", "checked": "YYYY-MM-DD" }. Found none: leave hours out. Never write hours you didn't find.
- "why": one line in the user's language: what it is known for, and what it gives that the plan doesn't. Write one for the item's own place too.
- "title": as the item's title would read with this place in it; "place" with name, lat and lng. A piece of its own where something is worth saying on arriving, by the rules for a stop's piece: annai says it there if they switch.
- A piece that mentions another item that has other places calls that item by what it is (lunch, the afternoon walk), not by its place's name: on the day it may be another. A piece names its own place, as any stop's does.
- One patch for each item, the list whole: patch({ path: "/trip/plan/<item>.json", changes: { why: "…", hours: { … }, alternatives: [ { title, place, why, hours, piece }, … ] } }).
- If you find the item's own place closed at its time (they haven't told you), don't switch it yourself: ask in your closing.
```

- "After" gains: name the items that have other places, and say they are in each item's details; name any meal or stop left without them, and
  why.

Why every meal and stop, or a word on the ones left out (fix round 4): the real check (substitute model, 6 days) gave other places to 16 of 24
stops, and two days of six stopped after the first, so a traveller would find a stop with nothing to switch to on the day. The count per stop stays the user's pick (U197, "Up to five, fewer where fewer are worth going to").
The block above is the section as the skill holds it since skill-words-next. Its first words (284c4b4c5, from the named model's rerun,
2026-12-07: other places on 4 of 18 stops, and her closing named 0 of 15 gaps): which items get other places is the walk's step 5 (each meal,
and each stop where they spend time, that isn't booked), the ones still without are named in her closing after step 7's look ("## After"),
and a closed place she finds herself is said and asked about, not switched (chief's C373). The named model's real check of those words
(2026-12-08: stops got other places 0 of 18, meals 10 of 12, while this section's examples were all food) gave a stop examples of its own,
looked for with nearby's sights at its place, and put the closed place's question in "## After"'s words, where the look moved too
(e99278d06; part 4's §7). Its own real check (2026-12-08: stops 9 of 18, meals 12 of 12) and re-read: the rain clause those examples ended on
needed a forecast the skill never asks for, and had taken out the meal's "indoors when the plan is outdoors", which is back, for a stop too.

The number "five" is Open question 1's (a test pins it with the answer). Why a piece per alternative only where worth it: it is what makes the
new place speak on arrival with no connection (the draft's own day); without one, online she is woken at the arrival (on-the-day), offline annai
says its arrival line. Each costs her 60 to 90 words of writing; the real check counts how many she writes and whether they keep the rules.
Why the line on other pieces: the draft's day has "the later pieces follow", and a morning stop's piece that says "then on to Cliffside Diner"
would be said, offline, after they switched lunch away from it (the check's M1); the real check counts pieces that name such a place, **and
pieces of an item or of its other places that don't name their own place** (the line's first wording, "in any piece", could be read as barring
that, and the check would not have noticed).

### 5.2 on-the-day (skills/on-the-day/SKILL.md)

Under "Arriving at a stop", one bullet:

```markdown
- They say it is closed or full, or a clear "not this one": if the item has other places (read it), switch to the one that fits best now with swap_place, without asking first (one tap switches back), looking its hours up first when they weren't checked today and you can (web_search, or its own page), and say which and why in a sentence; the others are one tap away in its details. With none, suggest one or two near here. Asked what else there is, read the item: its other places come first.
```

The hours look-up: `hours.checked` is the evening before or earlier, and a place closed today is the likeliest to be sent to by a switch made
on stale hours. The line asks her to look them up first when she can, and when she can't, to switch on what is stored; she doesn't write the
new hours back (one more patch of the list whole). Told "it's full" with on-the-day not loaded, the real check found no look-up before a switch
(0 of 5 swaps, plan-ahead-3-real-report.md), so the clause is in `swap_place`'s description too, the one place that reaches her then (fix round 4,
§5.4). Whether the line works is open: on the substitute model the look-up it asks for didn't fire in 11 of 11 switches, 0 of 5 in the real
check and 0 of 6 in the rerun with the description's clause (plan-ahead-3-real3-report.md, 2026-12-02: a different harness, on round 4's head,
whose control didn't reproduce the real check); she switched on the stored hours, and no run switched to the place stored closed (0 of 5, 0 of
6). It is read again, with the hours hand-check, on the user's own model once the Anthropic test key answers, or on the named model in U195's rerun (docs/progress/plan-ahead.md, "The rerun's calls"; docs/progress.md, U195's row), not taken as a measured result.

She switches herself here and doesn't ask: Open question 2, its recommended form (chief's decision C373; the user's point 6, "I basically need to ask shiori for
everything", and one tap switches again). "A clear 'not this one'", not "not what they want": a passing doubt is no switch (the check's C3).
The real check found her offering and asking instead ("Shall we head there instead?": 7 swaps in 18 runs on the substitute, none in the named
model's 10 complete runs), so the line and the tool's description say "without asking first (one tap switches back)". And asked what else there
is, in Japanese she looked places up afresh (3 of 3; English read the item, 3 of 3), and one run then switched to a place she had never named:
the line and the description say to read the item first (fix round 4).

### 5.3 replanning (skills/replanning/SKILL.md)

Step 3 gains a sentence: `A flexible item with other places (read it): when one fits the new plan better (nearer, open at the new time), propose it and ask; on a yes, switch with swap_place.`
Here she asks: nobody said the place failed, so it is the real choice step 4 asks about (Open question 2's recommended form). Step 6 ("A moved
or swapped item's piece may no longer fit") stays.

### 5.4 The tool: `swap_place`

Beside `patch` in the Files plugin (src/plugins/files/index.js:258-275, checked), with its helpers (`where`, `writable`, `turnOf`: :36-38,
checked; `turnOf` marks a hand-over's writes for its Undo). Kokoro's and one Shiori's (registered tools); not Koe's.

```js
name: 'swap_place', group: 'Files',
description: 'Switch a plan item to one of its other places. A plan item may carry "alternatives": other places for it, each with its title, place, why, dated hours and maybe its own piece (the prepare-a-day skill writes them). Asked what else there is, read the item: its other places come first. The one you name takes the item\'s title, place, why, hours, piece and notes, and the item\'s own go into the list where it was, so the same call with the old title switches back; the time stays. Use it when the user picks one, or says the planned place is closed or full: then switch without asking first (one tap switches back) to the one that fits best, looking its hours up first if not checked today and you can, and say which. A place with coordinates gets annai\'s arrival and its piece there before the item\'s end, and the directions; one with only a name, its piece at the item\'s start if switched to by 2 minutes after.',
input: { type: 'object', properties: { path: PATH, to: { type: 'string', description: "the other place's title, or its place's name" } }, required: ['path', 'to'] },
```

Its scope sentence is short, as the description is in every request: the arrival and its piece there are for a place with coordinates reached
before the item's end (the arrival window ends there, or 3 hours after the start for an item with no end, and for a stay with none at its
lodging booking's check-out when that is after its start, though a stay carries no other places: §3.3; the description keeps "before the item's end", as an item with no end
switched more than 3 hours after its start is rare, and every request pays for the clause), and the
directions too (the timetable's legs, Driving's next stop and its Directions
need a point; only Open in Maps reaches a name); a place with only a name has its piece at the item's start, which a swap made 2 minutes or more
after the start no longer reaches (§2.4, Q-BP 9). The real check's three (§5.2) are its "Asked what else there is" sentence, "without asking first
(one tap switches back)" and "looking its hours up first if not checked today and you can": 910 characters, 180 more than before fix round 4
(730, at eb8e42850; recounted in fix round 7): the three clauses add 177 (69, 44 and 59 for their words, 5 more for the spaces and commas that
join them), the scope sentence's two qualifiers 28, and "dated hours" for "the hours you checked with the date," saves 25.

Its answer: `Switched /trip/plan/lunch.json to "Lunch at Harbour Grill"; "Lunch at Cliffside Diner" is among its other places now.` Not
found: an error naming the titles there are (`… has no other place called "X". Its other places: "…", "…".`), or that the item has none. Two
or more match: an error naming them with their places (`… has more than one other place called "Lunch": "Lunch" (Harbour Grill), "Lunch"
(Dune Café). Name the place.`).

**One sentence in her core instructions** (src/core/agent/instructions.js:22, `CORE`, checked). That always-read line says "When the user
picks a place you suggested and is going there now, add it as its own plan item …"; at "go with the second one", after she read out lunch's
other places, it would win and give two lunches, the old one still at Cliffside (the check's B5). It gains, at its end: "When it is one of the
other places of the plan item for this time, use swap_place instead (one of another time's item: add it as above)." (Its first wording, "of a
plan item's other places", would have sent "let's stop at Harbour Grill for a drink now", one of tonight's dinner's other places, to a switch
of dinner, and the drink stop would never be planned: a review's reading of the words, not a run on a model; the real check counts it, below.
The item of this time is swapped, another time's gets its own new item.) No other line: the tool's description names the field and when to use it, and part 2's
real check found skills unread on ordinary asks (0 of 6), so the tool, which is in every request, is the one place that reaches her when the
traveller says a place is closed (part 2 §5.2).

## 6. Her context and Koe's

| What | Carried | Why |
|---|---|---|
| Kokoro's and one Shiori's now block | nothing new | point 2: a list read rarely isn't grown into every request; she reads the item when a place fails |
| their tool list | `swap_place`'s definition, about 1 KB (its description 910 characters since fix round 4, §5.4), in the cached prefix | the one way she knows alternatives exist and how to use them, without a skill |
| their core instructions | one sentence, 136 characters (the fix round's; the spec's first was about 70), in the cached prefix | §5.4: the picked-place line would otherwise add a second item |
| Koe's `<today>` view | nothing new: its rows already show the item's current title and place (koe/context.js:40-50, checked) | Koe doesn't swap |
| a read of an item | the whole file, alternatives included: up to about 4 KB for five with pieces **(my estimate)** | only when she reads it |

How much plan ahead costs and saves per request is the measurement the user asked for after plan ahead; part 3 adds one tool's definition and
one sentence to it. The Deferred entry "On a prepared day, Shiori's own "next in the plan" can be all spots, and keeps a spot already passed"
(docs/limitations.md) is where an item already begun, missing from her block, belongs too (its widening is proposed after the drafts).

## 7. With Live open, each voice mode, no voice

Part 3 differs from parts 1 and 2 nowhere:

- **The swap** writes a file and makes no sound, in every mode. Nobody is told (§3.5); a live session open then keeps its view from its open
  (draft 4).
- **Her swap**, asked, is an ordinary turn of hers: said, shown or live as her turns are in that mode.
- **The new place's piece** is part 1's: said as written by annai through the reminders' path, Live cut and told as for any piece, a silent
  card before the first tap. **Its end** is part 2's.

## 8. Numbers and their reasons

| Number | Value | Reason | Revisit |
|---|---|---|---|
| other places per item | up to five, fewer where fewer are worth going to (skill) | §2.3: a judgement against "plenty" and one evening's look-ups; not measured | Open question 1; the real check's counts per day |
| a cap in the format | none | RULES #11: no cap until a real need (as `piece`) | a real file or a screen that misbehaves |
| `hours.checked` | a date, to the day, where the trip is | the agreed "with the date"; opening hours change by the day of the week, not the hour **(my reading)** | — |
| the same place, for a spent arrival | the same lat, lng and name, exactly | §3.3: alternatives in a town sit within the 300 m circle of each other, and two in one building at one point; all come from the same file, so equal text reads as equal numbers **(my reading)** | a trace showing arrivals repeated after a pin or a name correction |
| no fix for longer than this, and the time inside starts over at the next | 10 minutes: `FRESH_MS` (live.js), reused, no new number | §3.3: it answers the question `FRESH_MS` already answers for every check, whether a position still says where they are; past it a fix no longer does (a place given by hand does until a GPS fix, a page start or GPS switched off), so the time inside claims nothing across it (design check 2) | a trace of walk-ins restarted after a look away of 10 to 15 minutes |

## 9. Not in part 3

A map of the alternatives (limit (c)); a route through them (limit (d)); alternatives for spots, stays, rides, fixed or booked items; annai
checking hours itself, or on the day; ratings, prices or menus stored; an alternative's piece said from the list (its first sentence is
shown); an arrival noticed at an alternative not swapped in (draft 6); a mark that lets the Undo chip stop at her swap (draft 5); a wider
arrival window for a swapped item (draft 1); an action on the arrival card; Koe swapping; a conversation line or a wake for a swap by tap;
alternatives as offline-pack stops; Prepare the day as one job (part 4); clips (part 5).

---

# Known-limitation drafts

For the main session to ask about, each its own question (RULES, "Known limitations need the user's OK"); none is written until the user or
chief agrees. Each also gets a line in the README's Itinerary section once approved.

### 1. A swapped-in place reached after the item's planned end: no piece, and its end line only by part 2's gate
- **Kind:** known limitation (written as its own entry, chief's decision C374, 2026-12-01, not as a widening of Q-BK 2's entry or of the approved
  entry "An item's end can come minutes after the traveller sat down", C371; the entry "At an item's end: no line with GPS off, a place picked on Driving or a place with no point; held only while moving fast" was written on the user's U244, and C371 was widened by
  their U244 and U245, 2026-12-05; C374's end-line words by their U244, its idea's words by their U245 and chief's decisions C475 and C476, 2026-12-05, written by the main session after the review of C475's build, 2026-12-06).
- **What the traveller sees:** they switch lunch (12:00 to 13:00) and reach the new place only after 13:00: annai doesn't say its piece there
  (it waits in lunch's details, with Say it; with draft 3, no "Not heard" if the first place's piece was heard). annai says lunch's end line there
  by part 2's end gate (U195): "Lunch at Harbour Grill: its planned time is over. Next …" at a fix of now inside the new place within the hour
  after its end (by car about a minute after parking), whenever they switched (U195; the hour: C366; once per item, as every end: if it was said at the first place before they left, nothing more comes at the other); the line waits while annai counts them as moving fast (when it can still come mid-drive, and the sensor's exact rule: the part 2 spec's §2.1). Shiori may add her idea with it when 45 minutes or more are free or nothing more is planned today (the time rule: U192, the part 2 spec's §3.2; no arrival needed: U245), at a place with no piece, or at one whose piece annai never gave there (chief's decision C475); as it follows the line, that is also mid-drive (the main session's reading; chief's decision C476). (Approved as
  chief's decision C374, 2026-12-01, and widened by the user's U244 and U245, 2026-12-05: the entry "A place switched in and reached after its
  item's planned end says no piece there", docs/limitations.md.)
- **Why:** an arrival counts only until the item's planned end, for every stop (`inPlace`, plan-watches.js); a window kept open for a swapped item
  would be state live mode doesn't have. The end's line reads no arrival (U195); her idea reads whether the item has a piece and its last arrival was at that place (C475; its four rare edges are a known limitation of their own, "The end reads the item's last arrival as its piece given there", C485). The off-plan gate reads an item's arrival, not one per place: per
  place it would wake Shiori "off plan" right after a switch to a place more than 3 km away.
- **Did the user ask for it:** no; it follows from part 2's arrival window, which holds for any stop, and from the end's gate as the user's
  U195 and U245 set it.
- **Revisit when:** a drive shows a switched-in place reached after its item's end.

### 2. An item's arrival, and its piece, come again when its place is switched back, moves or is renamed
- **Kind:** known limitation. (Its words are wider than the ones decided: Q-BP 4, chief's decision C375, was on "moves"; "or is renamed" is the
  addition, made because the arrival is spent by lat, lng and name, so that two places at one point, two stalls in one hall, each arrive. Pending
  chief's answer: docs/progress.md, Q-BP 4; Calls to confirm 22.)
- **What the traveller sees:** after they switched to a second place and its arrival came, switching back to the first says the first
  place's piece again on reaching it, at once when they have stopped within 300 m of it (2 minutes; or, with no piece, Shiori is woken for the
  arrival again online); and a meal or a stop whose pin Shiori moves, or whose place she renames (a corrected spelling, say), after they arrived
  arrives again where the pin now is, and says its piece again (at once, when they are still stopped there). A spot's piece is not said again
  when its pin moves or its name changes (`near` stays spent once fired: part 1's rule, kept).
- **Why:** an arrival is spent for the place it was made at, by its lat, lng and name, so a swapped-in place speaks on arrival (§3.3); remembering
  every place an item arrived at is more state for a back-and-forth, a corrected pin or a corrected name.
- **Did the user ask for it:** no; it is the cost of the swapped-in place speaking on arrival, which the agreed shape asks for ("the directions,
  reminders and pieces follow").
- **Revisit when:** a trace shows pieces repeated this way.

### 3. After a swap, the new place's missed piece isn't marked "Not heard" when the first place's was heard
- **Kind:** known limitation.
- **What the traveller sees:** they heard the first place's piece, switched, and annai was off screen as they reached the second: the
  Itinerary shows no "Not heard" beside the second place's piece. Its details still show it, with Say it.
- **Why:** "Not heard" reads which items' pieces were heard by the item's path (part 1, Q-BF 2); telling two pieces of one item apart needs a
  field the said entry doesn't carry, or matching on words.
- **Did the user ask for it:** no; the mark is theirs (Q-BF 2, "Keep the mark (Recommended)", 2026-11-30), and this is a case it misses.
- **Revisit when:** a drive shows it, or the said state is keyed by path and place (the piece-repeat Deferred entry's fix, §3.3).

### 4. A Live session open during a swap by tap keeps the old place until it closes
- **Kind:** known limitation.
- **What the traveller sees:** with a Live session open as they switch a place by tap, that session still has the old place: asked "where are
  we eating?" in it, she may name the place they switched away from. Koe · Chat and Kokoro see the new place at their next turn; the new
  place's arrival or piece tells the session when they get there; a session opened after the swap has the new place.
- **Why:** a live session reads the trip's view when it opens (halves.js:830); telling it would be a new log line read by every half, for a
  moment the session's close settles, and a wake for it would be one she sleeps through (the user, 2026-11-16).
- **Did the user ask for it:** no; their point 4 has her on the day "to make sure everything is still on track", which this works against
  for the length of one session.
- **Revisit when:** a trace shows her naming a place switched away within a Live session.

### 5. After Shiori switches a place, the row's Undo takes back all her changes to the item since the traveller's last
- **Kind:** deferred (the main session's call, 2026-12-01: the same holds on main since part 1 for any change of hers on the day to an item she prepared the evening before, say lunch moved later, so it is fixed for every write of hers, not for the swap alone: her run ends where a new turn of hers began, a mark on her writes' log entries that `beforeShiori` reads; the next version, with its lessons entry). Part 3 builds the chip as it is.
- **What the traveller sees:** after "Cliffside is full" and her switch, the row's "Changed by Shiori · Undo" brings lunch back as it was
  before all her writes on it in a row: on a prepared day that is before the evening's prepare, so lunch returns to Cliffside without its
  piece, why, hours or other places; on a lunch she added, the chip ("Added by Shiori · Undo") offers to remove it. Go here instead under the
  old place gives back exactly the lunch before her switch, and Change it's history holds every version.
- **Why:** the file's history can't tell her swap from her other writes (§3.2). The fix, a `swap` mark on her swap's log entry at which
  `beforeShiori` ends her run, is about six lines and their tests, but a new field in every trip's log, backups and shares: a stored format's
  change, with its lessons entry (RULES, "APIs").
- **Did the user ask for it:** in part: the agreed shape says a swap is "a patch, so Undo works" (part 1, "The five parts"); after her swap,
  Undo works exactly through Go here instead, and the chip does more.
- **Revisit when:** the next version (Deferred), or sooner if a trace or the user shows the chip tapped after a change of hers on a prepared item.

### 6. Going to one of the other places without switching to it: annai treats it as off the plan
- **Kind:** known limitation.
- **What the traveller sees:** they drive to Harbour Grill without tapping Go here instead: annai says nothing there (no arrival, no piece, no
  end line: lunch is still at Cliffside). When Harbour Grill is more than 3 km from Cliffside, Shiori is woken "off plan" after lunch's first
  10 minutes, within its first hour (offline, annai's own line names the planned place: live.js:1762-1765, **my reading**); after 20 minutes
  stopped 500 m or more from every plan place, the "stopped somewhere not on the plan" wake may come (`linger`). Nearer than that, nothing.
  Switching then by one tap says its piece at once (they are inside its circle and stopped: §3.3).
- **Why:** noticing an arrival at a place that isn't the item's is a second arrival rule (a watch for every alternative), for a choice one
  tap tells annai.
- **Did the user ask for it:** no; the agreed shape has the switch as one tap ("one tap swaps one in"), and this is what happens without it.
- **Revisit when:** a drive or a trace shows travellers going to another place without switching.

## Proposed for the main session: a Deferred entry widened (no question)

The entry "On a prepared day, Shiori's own "next in the plan" can be all spots, and keeps a spot already passed" (docs/limitations.md), whose
revisit is the context measurement after plan ahead: its title gains ", and leaves out an item already begun", and its "What the traveller
sees" gains: "An item already begun isn't in it either (it lists items whose start is still to come), so right after the traveller switches
its place by tap (plan ahead part 3), asked where they are eating she may name the old place, until she reads the plan or the new place's
arrival tells her." Its why and revisit stay.

---

# Every place the change must reach

**Stored data and its readers**
- src/plugins/core-schemas/schemas.js: `why`, `hours`, `alternatives` in `PLAN_ITEM_SCHEMA` (§2.4), the alternative's properties picked from
  the item's by `PLACE_FIELDS`, `title` and `place` required.
- src/core/plan.js: `PLACE_FIELDS`, `alternativesOf`, `findAlternative` (every match), `swapped`, `swapPlace` (with its `not-among` and
  `ambiguous` codes).

**Live mode**
- src/core/live/live.js: `#spent` binds `arrived` to the place its last firing was made at, and `#loadPlan` starts a one-time watch without
  memory when its place differs from the plan loaded before, or the watch is new, or the trip in play changed (both through one `samePlace`:
  lat, lng and name; §3.3); `#onFix` tells the checks whether annai had lost them before this fix (`lost` on the Moment: none, or one more
  than `FRESH_MS` older; a place given by hand never ages), through one `fresh` that `#moment` reads too (fix round 6, §3.3). Unchanged: `m.fired`, the catch-up, the relay,
  `passed()`, the arrival window.
- src/core/live/triggers.js: the Moment gains an optional `lost` (fix round 6).
- src/core/live/plan-watches.js: `CHECK.arrived` keeps no place for its count of the time inside (the count is the watch's), starts it over at
  a new fix that isn't inside the circle and at the first fix after annai had lost them, and reads the window where it reads the count
  (`insideSince`, for `NEXT.arrived` too: the 5 minutes count from the later of the first fix inside and the window's opening) (fix round 6,
  design check 2, §3.3).

**Tools and her instructions**
- src/plugins/files/index.js: `swap_place` (§5.4).
- src/core/agent/instructions.js: the picked-place line's sentence (§5.4).
- src/core/koe/tools.js: `lightChange` refuses a new flexible item with `alternatives`, and a move of an item whose other places carry a piece (§3.7).

**Screens**
- src/ui/screens/item.js: the item's own why and hours; Other places with each piece's first sentence; Go here instead; the toast and errors
  (§4.1).
- src/ui/screens/plan.js: the row's count (§4.2).
- src/ui/base.css: the section, its entries, the count line.

**Skills**
- skills/prepare-a-day/SKILL.md (§5.1), skills/on-the-day/SKILL.md (§5.2), skills/replanning/SKILL.md (§5.3); then `npm run stamp`, so
  shell.json lists the changed files and the service worker keeps them (part 1's note).

**Words**: the seven strings of §4.4 in l10n/ja.tsv, zh-Hans.tsv, zh-Hant.tsv (and what the strings step builds from them), re-read before
merge (§4.4).

**Not changed (checked):** the watches' own construction in src/core/live/plan-watches.js (`planWatches` takes the item's current place:
rebuilt on every plan change), the offline pack (`planStops`, §3.6), src/core/ics.js, Driving (src/ui/screens/drive.js), the conversation (talk.js), both halves' context
(context.js, koe/context.js), transcript.js, halves.js, the push relay (it mirrors leave and coming-up only: live.js:614, checked),
the workspace and its log (draft 5), backups and import (§2.5).

**Docs**
- The main spec: §4.4 (a plan item's `why`, `hours`, `alternatives`), §7.2 (the tools: `swap_place`; Koe's light changes refuse a new item with
  alternatives), §11.3 (an arrival is spent for the place it was made at; a piece said once "for its place"), §16.2 (an item's details: its why
  and hours, Other places; the Itinerary row's count).
- Part 1's spec: "The five parts", Part 3: "a few" as Open question 1 answers it, and "the swap's patch" as the swap that writes the item
  (§3.1); its stale reference for the plan's re-read (:76, live.js:1187-1189, now the catch-up's header: the re-read is live.js:1211-1213);
  and :223's "moving the item in time or to another place keeps them spent", which part 3's rule changes for arrivals.
- README, "Itinerary and bookings": other places and Go here instead, and that a note goes with its place; one line for each approved
  limitation.
- docs/limitations.md: the Deferred piece-repeat entry's text (§3.3); the Deferred "next in the plan" entry widened (proposed above); the
  approved drafts (the main session).
- docs/lessons-full.md and docs/lessons.md, 2026-12-01 (the main session's call; proposed): **An arrival is spent for the place it was made
  at**: a one-time event of a record is spent for what it fired on (a time, a place), not for the record: when that moves (a plan item's
  place swapped for another), the event comes again; and compare exactly what it fired on, not within a tolerance, where two real choices can
  sit inside the tolerance; and what it counted on the way belongs to the place it counted for, so it starts over where that place changes,
  not at a change elsewhere; and a duration kept as a start time claims everything between then and now, so bound it by how long one reading
  stands for the present (the freshness the reader already has), not by each thing that could have changed meanwhile. (Part 1 read the
  arrival as the item's, moving it to another place keeping it said; a swap at a closed place proved it wrong.)
- docs/progress.md: part 3's row (the main session).

---

# Tests

## Unit (test/unit)

- **plan.test.js:** `PLACE_FIELDS` (no `booking`); `alternativesOf` (no list, a non-array, entries with no title: none); `findAlternative` by
  title, by place name, ignoring case and runs of spaces, every match, none; `swapped` field by field (the chosen one's value whole, or the
  key removed; the item's own at `k`, the others as they were; `id`, `kind`, `fixed`, `priority`, `start`, `end`, `booking` untouched), with an
  `address` on the item's place only, a place with no lat and lng on one side, and `hours` on one side only; for a list of five, for every `k`,
  swapping twice gives the same values, by deep equality (RULES #12: every outcome, not a sample). `swapPlace` through a workspace: the tap's
  entry found again in the lock by what it holds (found: swapped, also in a list with an entry added in front, one before it taken away,
  reordered, or the entry's keys in another order; changed or gone: `not-among` and nothing written); her name matching two:
  `ambiguous`, nothing written; the write recorded under the author who swapped (`user`, `shiori`); a schema refusal (an item with no place)
  leaves the file as it was. `beforeShiori` after her swap on an item she prepared: the swap written, then the version before the prepare; on
  one she added: the swap written, then remove (draft 5, pinned).
- **schema.test.js:** `why` with a non-space; `hours` needs `text` and `checked`, `checked` a real date; `alternatives` an array of objects
  with a `title` and a `place`; an alternative's fields checked as the item's; extra fields accepted, and read back as written.
- **live engine** (test/unit/live-alternatives.test.js, on the kit of live-kit.js): an arrival made at the first place; the item's place swapped: arriving at the second makes its
  arrival, says its piece (`remind`, no model call), and logs a firing with the second place; online with no piece, the arrival wake names
  the second place; offline, annai's arrival line, and the wake held until the connection is back, then sent once. A new name at the same lat and lng:
  a new place, its arrival and piece again (draft 2); two places at one point, each arrives (two stalls in one hall). A car that sat at the first
  place and drives past the swapped-in one 150 m on is not told it arrived (the time inside restarts at the plan change); parked there later, it
  is. A car that arrived at a place, drove off, and drives back through it as the place is renamed, or swapped for the other stall at the same
  point, is not told it arrived by the earlier visit's time inside; parked there later, it is; each with its control with no change. A swap to
  the second place and back to the first (spent) and a third swap to the second as the car drives through it, said nothing until it parks there,
  with its control with no switch back and no third swap (the re-review's Opus F1); a car that crept 4.5 minutes inside the first place's circle
  before any arrival, then switched to the second and driven on past it, no arrival (the design check's P2). A change elsewhere in the plan keeps
  the count (fix round 4): a walk-in arrival comes at 12:03:00 with an unrelated item's note patched at 12:02, once only, and a 2-minute stop
  arrives on time, at its 2 minutes, through a patch of the same kind (the design check's P3, re-pinned); walking round the place from 12:00 with
  a note patched at 12:03 and leaving by 12:07:40, the arrival and its piece at 12:05:00, as without the note; walking round it from 12:52 with a
  note at 12:56, the arrival and its piece at 12:57:00 and the end line at 13:00, as without it (the re-review's code F1 and Opus F1); the walk
  from 12:00 the same with a booking written, trip.json edited, or lunch moved to 12:30 while its window holds them (fix round 5). A count cut
  short by the window's close doesn't outlive it (fix round 5, re-review 4's tests-2 F1 and tests-1 F-1): walking round from 12:57, never
  stopped, lunch ending at 13:00, off by car, then lunch moved to 17:00 after the window shut or while they still walk there, a car through the
  circle as the moved window opens at 14:00 is not told it arrived; moved to 18:00, the evening's first fix already inside as they drive through
  is no arrival, and parked there at 18:40 they get its arrival and its piece (since fix round 6 two rules hold each, either alone: their first
  fix outside the circle as they leave starts the count over; and the moved window counts its 5 minutes from its opening at 14:00, or, in the
  evening, the first fix after five hours with none starts the count over).
  The count holds only while annai knows where they are (fix round 6, design check 2, re-review 5): the walk round from 12:57, the last fix at
  12:59:55 inside, then with no fix until the car through the circle (annai on screen with the GPS silent for an hour, GPS switched off at 13:00
  and on at 14:00:20, or annai out of view to 14:30 with its first fix 45 s after), lunch moved to 17:00 meanwhile: no arrival as the car
  passes, and the evening's visit at 17:10 gets its arrival at 17:12 and its piece; the same with lunch moved to 14:30, its moved window holding
  the walk's start, and the car at 14:40: no arrival; with no change to the plan, a 3-minute walk from 12:00, the GPS off from 12:03 to 12:30,
  then the car: no arrival; the GPS off from 12:03:05 to 12:04:30 of a walk from 12:00, walking on: the arrival and its piece at 12:09:35, 5
  minutes after the first fix back (the rule's cost, at any length; re-review 6); lunch moved to the evening and back (Undo) as they walk
  round from 12:00: the arrival at 12:05 and its piece, as without it; out of view 13 minutes of a walk-in, the first fix back on the far side
  of the loop at 12:15:20: the arrival at 12:20:20 (the rule's cost). And its edges hold: out of view for a minute (a catch-up's first look) or for 8 minutes, the count is kept (the arrival at 12:05
  and at the first fix back, 12:10:20); walking round from 12:57 on with fixes all along, lunch moved to 17:00 at 13:05, the arrival at 14:05,
  5 minutes after the moved window opens. `linger`
  keeps where live mode first found them across a plan change: stopped back there, no wake; first found at the diner and stopped 20 minutes
  5 km away, its wake (the re-review's tests F1). An old firing with no `place`: spent. A
  restart after both firings: spent for the second (recalled in order). A swap to a place within 300 m of where they stand and have been
  stopped: its arrival at the next look, its piece said then. The second place reached after the item's end: no arrival, no piece; the end
  line there in both cases (a swap made at the first place, or before any arrival: U195), a minute after parking; on an item with no piece, her
  add-on there whether or not the first place had an arrival (draft 1; U245); with pieces, her add-on there, the new place's piece never given there,
  after a switch before any arrival and after one made at the first place after its arrival, and none when its arrival there before the end gave
  its piece (C475, as its fix round 1 reads the arrival's place). Off-plan stays quiet after a swap made
  at the first place (its gate). Swapped back before the second arrival: the first is not said again; after it: said again (draft 2, pinned). A
  swap before any arrival: the second's arrival comes as any.
- **koe-tools.test.js:** a new flexible item with an `alternatives` key, even an empty one, is a bigger change; a patch of `alternatives`,
  `title` or `place` is too (already, by `MOVABLE`); moving an item (its start or end) whose other place carries a piece is bigger, with no
  piece among them it stays light, and notes and priority do.
- **plugin-files.test.js:** `swap_place` by title, by place name, in another case; an unknown title's error names the titles there are; two
  matches name their places; an item with none says so; the write is Shiori's with a hand-over's mark; the answer's words.
- **builtin-skills.test.js:** prepare-a-day names `alternatives`, `why`, `hours` with `text` and `checked`, the number of Open question 1, and
  the line on other pieces; on-the-day and replanning name `swap_place`, which is a registered tool; the tool's description names
  `alternatives`; the picked-place line of `CORE` (pinned whole in the test "the moments' words") with its new sentence; the piece-repeat sentence of
  prepare-a-day with each case's moment, and the line on other pieces with its own-piece sentence; on-the-day's hours look-up; the tool
  description's "a place with coordinates gets annai's arrival and its piece there before the item's end, and the directions; one with only a
  name, its piece at the item's start if switched to by 2 minutes after"; the skill's "at its start, for an item with no place, or a place with no
  lat and lng"; the end clause of prepare-a-day and plan-a-trip (since U195's build, "at the end of a stop with lat and lng and an end (not a spot, an
  all-day item, a flight, train, ferry, bus or coach), while they are there" ("still there" until U245's fix round 8), with no "saw them arrive"); the real check's three (fix round 4), in
  the tool's description and on-the-day's line ("without asking first (one tap switches back)", the hours looked up first, "Asked what else
  there is, read the item"), and prepare-a-day's line on every meal and stop, and its After.
- **agent-fresh.test.js:** the Start-fresh test with housekeeping due fails without `#lastPrompt = 0` in `startFresh`: a 16,000 window, 12,000
  counted by the provider, and a next message that would start housekeeping from the stale count (the test had been unable to fail since it was
  written).
- **agent-pdf-refused.test.js:** the windows that annai's own count is held against are set relative to the request's base (her instructions and
  tools), so a change of her instructions moves them with it: set in tokens they were retuned twice on 2026-12-01 (53d08e8b4, c3d1f5c8b).
- **strings and l10n tests:** the new words.

## End to end (test/e2e)

A new **plan-alternatives.spec.js**, with a made-up day: lunch at Cliffside Diner (12:00 to 13:00, a piece) with three other places (one with
a piece, one with no hours), and Gull Point at 14:30:
- The Itinerary's row says "3 other places"; the details show lunch's own why and "Hours · … · checked …" in the screens' language, then Other
  places with each why, hours (none for the one with no hours), the first sentence of the one with a piece, Open in Maps and Go here instead.
- Go here instead: the toast with the places' names; the details now show Harbour Grill, its why, hours and piece; Cliffside Diner is in the
  list where Harbour Grill was; the file's value equals `swapped`'s; the row has no Undo chip; Driving's strip and maps card and the Itinerary's
  leg go to Harbour Grill. Go here instead under Cliffside Diner: the same values as before.
- The trip simulation: arriving at Cliffside, its piece; the swap; parked at Harbour Grill, its piece, with **no request to the main
  model** (the stand-in's count); the same with the network cut after the swap (the context offline: the page reads offline, the pieces and the end line are
  on their cards, and the page's own requests to the main model after the cut, counted at the page since the cut fails every request before it reaches
  the stand-in, are none; annai still tries its voice first and falls over, so no count is made of that); at 13:00 inside Harbour Grill, annai's
  end line (part 2); the conversation holds the two pieces and no line for the swap.
- A swap by Shiori (the stand-in calls `swap_place`) on a lunch the stand-in prepared the evening before (her write: piece, why, hours, other
  places): the row's "Changed by Shiori · Undo"; Go here instead under Cliffside Diner gives back the prepared lunch; in a second run, the
  chip brings back lunch as before her prepare (draft 5, pinned).
- A list changed after the details were drawn (a write by the stand-in), the entry's words changed, then the entry taken away: each tap's toast
  says the place has changed or isn't among them (one sentence, true for both), nothing written; one reordered instead: the tap swaps the place
  they tapped, its toast true; the item deleted meanwhile: "This isn't on the itinerary".
- In each language: the new words.

Run with them, unchanged or updated with a reason: plan-ahead.spec.js, plan-moments.spec.js, plan.spec.js, drive.spec.js, live.spec.js,
file-details.spec.js, roundtrip.spec.js (an item with alternatives survives export and import), l10n.spec.js, trace.spec.js.

## Real things (RULES #12)

Before merge, through the agent with the real skills, as parts 1 and 2's checks ran (the build machine's notes). The model: gemini-3-flash-preview,
Kokoro's and Koe · Chat's (the named model of parts 1 and 2), and gemini-3.8-live for Koe · Realtime, on the free keys, 3 runs a cell. Their
daily cap cut part 2's check to 1 to 3 runs a cell: where it runs out, the rest runs on a substitute, gemini-3.5-flash-lite as part 2's did, or
the user's Step key or local models, which they allowed for tests (2026-11-19), each result labelled with its model.

- **prepare-a-day writes other places,** on a made-up day with two meals and two other stops, a spot-worthy drive, one booked dinner and a
  stay; 2 cells (English, Japanese), 6 runs. It must show: alternatives on meals and stops only (none on the spot, the stay or the booked
  dinner); at most the skill's number per item, and how many per item she keeps; each with a title, a place with lat and lng, a why in the
  user's language, and `hours` with `checked` the run's date where the trip is, its text found in a look-up's result in the run's trace (count
  hours written with no such result: expected none); none closed at the item's time by its own hours; the item's own why and hours; no hours
  or prices in any piece (part 1's pins); no piece naming the place of another item that has other places (count), and each piece of an item or
  of one of its other places naming its own place, as a stop's does (count those that don't); the patch accepted by the schema (count
  refusals); how many alternatives have a place with no lat and lng (the skill asks for coordinates: count those that don't). Counted for Open
  question 1 and part 4's budget: model steps, look-ups, wall time and cost per day.
- **A swap asked,** 8 cells, 24 runs: "Cliffside Diner is full" typed with one Shiori, typed with Koe · Chat and Kokoro, said with Koe ·
  Realtime; and "go with the second one" after she named them, with one Shiori; each in English and Japanese. It must show: she reads the item
  and calls `swap_place` with a title that is there (count invalid calls: expected none), says which in a sentence, the second one named is
  the one switched, and no new plan item is added (the core sentence); Koe asks Kokoro and patches nothing; seconds from the ask to the write;
  and, when the item's hours were checked on another day, whether she looks the switched-to place's hours up before the switch (count the
  look-ups before it; with on-the-day not loaded the tool's description is all she has: if she doesn't, §5.2's clause moves into it).
- **A drink at another time's item's place,** 2 cells (English, Japanese), 6 runs: at a time before dinner's item starts (the afternoon), "let's
  stop at Harbour Grill for a drink now", Harbour Grill being one of dinner's other places. It must show a new plan item for the drink with its place and a start, and no
  `swap_place` on dinner (count the wrong ones): the core sentence's second half (§5.4).
- **One real drive after release,** the user's: whether a swap at a closed place leads to the new piece on arrival, and whether five are too
  many or too few.

The command: `npm run check` (types, unit tests, size, stamp, catalog, strings), then the e2e specs above with Playwright. The size budget
grows by the feature's own bytes, with its reason, as parts 1 and 2's did.

---

# Open questions for the main session

1. **How many other places for a meal or a stop.** The user's words, 2026-11-29 (point 4): "have places for food or other stuff pre-planned
   ( also have plenty of alternative options )"; the agreed shape's "a few" is the draft's, picked inside a recommended bundle, so the user's
   own word weighs more (RULES, "Working with the user"). The number is a judgement, not a measurement (§2.3). *Recommended:* up to five per
   meal or stop, fewer where fewer are worth going to, no cap in the format; reported with the answer: the real check's counts per day, and
   how many she actually keeps per item ("fewer where fewer are worth going to" may give two or three). Other answers: three (the draft's "a
   few"); eight; no number, as many as are worth it. Any answer is one line of the skill and one test.
2. **When told a place is closed or full, does she switch by herself?** (Decided: chief's decision C373, 2026-12-01, Q-BP 2, option (a) as
   recommended below; not the user's words.) The user's words, 2026-11-29 (point 6): "I basically need to ask
   shiori for everything". *Recommended:* yes: told it is closed or full, or a clear "not this one", she switches to the best of its other
   places and says which; one tap under Other places swaps back, so nothing is lost; when she replans on her own (running late, off the plan)
   she proposes and asks (§5.2, §5.3). Other answer: she always proposes and asks first.

# Calls to confirm

Each place this spec went beyond the user's words, the draft, the agreed shape or parts 1 and 2:

1. **An alternative is a plan item's where-and-what** (`title`, `place`, `why`, `hours`, `piece`, `notes`: `PLACE_FIELDS`), and the swap
   exchanges exactly those, each whole, both ways, so it is its own inverse. Notes move with the place; a booking stays on the item (§3.1,
   §2.2).
2. **The item itself may carry `why` and `hours`,** and the skill checks the planned place's hours too (beyond "each alternative"): the swap
   moves them onto the item, and the planned place's hours are the likeliest to matter (§2.1, §5.1).
3. **`hours` is one object, `{ text, checked }`,** `checked` a date where the trip is; never said by annai (§2.1).
4. **The traveller's Undo is the swap itself:** the old place goes back into the list where the chosen one was, so Go here instead under it
   gives back the same values; no Undo chip for a swap by tap, as for any change of theirs (§3.2).
5. **An arrival is spent for the place it was made at, by exact coordinates and name,** for every move or rename of an item's place, not only
   swaps (§3.3): it reverses part 1's "moving it to another place keeps it said" for arrivals; drafts 1 and 2 are its costs. `m.fired` stays "any
   arrival", and the arrival window still ends at the item's end (3 hours after its start when it has none; a stay with no end of its own, at
   its lodging booking's check-out when that is after the item's start, else 3 hours after the start too).
6. **A new tool, `swap_place`, for Kokoro and one Shiori, not Koe,** and one sentence on it in her core instructions' picked-place line
   (§5.4, §3.7).
7. **Koe refuses a new flexible item with `alternatives`** (one condition in `lightChange`), the form of "only Shiori writes pieces" (§3.7).
8. **Told to no one:** a swap by tap writes no conversation line and wakes nobody (§3.5; draft 4 and the proposed Deferred widening).
9. **She switches by herself** when told a place is closed or full, or a clear "not this one", and says which; in replanning she proposes and
   asks (§5.2, §5.3): Open question 2's recommended form, decided by chief (C373, 2026-12-01; not the user's words).
10. **Alternatives are no offline-pack stops** (§3.6).
11. **Screens:** Other places in an item's details, each with its piece's first sentence, and a count on the Itinerary's row; nothing on
    Driving, the conversation or the arrival card (§4).
12. **No cap in the format,** and up to five in the skill, pending Open question 1 (§2.3).
13. **An alternative requires `title` and `place`,** and its schema stays open (§2.4).
14. **A piece per alternative where worth it,** by a stop's rules (§5.1).
15. **A lessons entry** for the arrival's spent rule (proposed wording in "Every place the change must reach").
16. **The swap writes the item whole, not as a merge patch** (the agreed shape says "as a patch"): one write in the file's history all the
    same, so Change it's Restore has every version; "the same file" after a swap back means the same values (§3.1).
17. **The tap names its entry by content,** found wherever the list now has it, refused only when none reads the same (first built by index
    and content); her tool refuses a name two entries share, naming their places (§3.1, §4.1, §5.4).
18. **The toast names the places, not the titles** (§3.4).
19. **A piece names another item that has other places by what it is, not its place** (§5.1), for the draft's "the later pieces follow".
20. **Alternatives open at the item's time that day,** as far as she can find (§5.1).
21. **The real check's size:** 3 runs a cell, 8 cells for the swap, 2 for prepare-a-day and 2 for a drink at another time's item's place, on the
    named model then a labelled substitute (Tests).

Added after the final review (the main session's calls on its findings, and on the re-review of that round):

22. **An arrival is spent by lat, lng and name,** so a rename at the same point is a new place: Known-limitation draft 2's words widen from "moves"
    to "moves or is renamed" (§3.3, draft 2). Q-BP 4 (chief's decision C375) was on "moves"; the wider words are not yet decided by chief
    (docs/progress.md, Q-BP 4).
23. **The time inside is the time annai has seen them inside the item's place, across silences of up to 10 minutes** (§3.3, the rule
    whole): at a plan load a one-time watch starts with no memory when its place (lat, lng and name, the one `samePlace` the spent rule reads
    too) differs from the same watch's in the plan loaded before, or the watch is new, or the trip in play changed (another trip, a trip
    archived and back, a new conversation opened outside the trip's dates, or the trip's dates ending and something else taking the play); a new
    fix that isn't inside the circle (outside it, or too inaccurate to place inside it) starts the count over, and so does the first fix after
    annai had lost them (after more than 10 minutes with none, `FRESH_MS`, or after none at all: a page start, GPS switched off and on at any
    length), each time from the next new fix inside; a place given by hand with no GPS stands until a GPS fix (a page start or GPS switched off drops it, as any fix), so no gap after it restarts the count; and the count holds nothing of the item's time: the window is read where the count is (it gates the arrival, and the 5
    minutes count from the later of the first fix inside and its opening). A car that sat at the first place and drives past the second, or
    back through a place renamed or swapped for another at the same point, or through the second after a swap away and back, or past the place
    after more than 10 minutes with no fix (or GPS switched off and on) since a walk-in there (a time move meanwhile or not), is not arrived by
    its time inside (coming back to annai, the gap rule and the stop's bridging still can, and within 10 minutes the time inside holds, by
    design, as on main: §3.3); the stop (`m.stop`) still carries over a plan change within one trip; a change elsewhere in the plan, or of the
    item's time, keeps the count, so a walk-in arrival comes on time. Its cost, a known limitation ("A walk-in annai lost track of starts its arrival over, and gets none if they leave within minutes", chief's C402): none on screen with the GPS silent while the last fix inside still stands (the clock arrives a walk-in at its 5 minutes, or at a 2-minute stop, on its last fix, which stands 10 minutes; someone already inside as the window opens is arrived there only while their last fix inside still stands, by a stop of 2 minutes or more (at the opening, when they had stopped 2 minutes or more before it) or at their 5 minutes from it; with no fix for more than 10 minutes by then, nothing comes until the first fix back, as in fix round 5: a GPS fix older than 10 minutes places no one); a walk-in not yet 5 minutes old when annai last had them
    starts over at the first fix back after more than 10 minutes with no fix where the gap rule doesn't arrive them (no first fix back inside within 15 seconds of annai coming back after 2 minutes or more away), or after GPS switched off and on at any length; after any silence, a first fix back inside the circle within 100 m (or its accuracy, when that is more) of a stop of 2 minutes or more inside it still arrives at that fix (the stop, kept while GPS stays on; not across a page start) (§3.3). How it got here: fix round 2 kept a place in the count's memory, and its re-review found a count still standing through a spent
    stretch; round 3 took the design check's C2 (every plan load starts the count over), and its re-review found C2's cost wider than put to
    chief (a walk-in arrival and its piece lost when they left within 5 minutes of any write to the plan, or when the restarted 5 minutes ran
    past the item's end, and a run of writes adding up); round 4 took the design check's exact variant (its C), which has no cost from a change
    elsewhere in the plan, so nothing is left for chief to accept; its re-review found a count cut short by the window's close standing through
    a time move at the same place (main did the same before part 3), and round 5 started the count over at a fix outside the window; its
    re-review found the count still standing across a stretch with no fix, and a move off them and back restarting a walk-in. Design check 2
    (2026-12-02) found what every finding since the first check needed, a count that claims time annai didn't see, and round 6 built its
    answer, option (e): the count and its memory across plan loads stay, as needed, and the count holds only while annai knows where they are.
24. **The tap names its entry by content alone** (§3.1; Calls 17): `swapPlace`'s tap pick is `{ entry }`, and `eq` of bookings.js is exported for it.
    Its refusal's toast is one sentence, true for both causes (the entry gone, or changed): a new string in four languages (§4.4).
25. **Her core instructions' picked-place sentence** says "the other places of the plan item for this time", 136 characters, not the first draft's
    70 (§5.4, §6): in every request.
26. **Koe's move of an item in time is refused when the item or one of its other places carries a piece** (§3.7; src/core/koe/tools.js:43-44).
27. **The skill lines:** the piece-repeat sentence names each case's moment; prepare-a-day's line on other pieces is about pieces that mention
    another item, "A piece that mentions another item that has other places calls that item by what it is (lunch, the afternoon walk), not by
    its place's name: on the day it may be another. A piece names its own place, as any stop's does." (its first wording, "in any piece", could
    be read as barring a piece that names its own place); and on-the-day's switch asks her to look up hours not checked today when she can
    (§5.1, §5.2; open: on the substitute model the look-up didn't fire in 11 of 11 switches, 5 in the real check, plan-ahead-3-real-report.md,
    and 6 in the rerun with the description's clause, plan-ahead-3-real3-report.md, a different harness on round 4's head whose control didn't
    reproduce the real check; it is read again, with the hours hand-check, on the user's own model once its test key answers, or on the named model in U195's rerun: docs/progress/plan-ahead.md, "The rerun's calls"; not taken as measured).
28. **`swap_place`'s description** says a place with coordinates gets annai's arrival and its piece there before the item's end (for an item
    with no end the window closes 3 hours after its start, a stay's at its lodging booking's check-out when that is after its start, though a
    stay carries no other places; the
    description doesn't say so, as such a late switch is rare and every request pays for the clause), and the directions, and one with only a name its piece at the item's start if switched to by 2 minutes after (§5.4, §2.4: a swap made 2 minutes or
    more after the start says no piece by itself, a known limitation asked as Q-BP 9); the skill's list of moments says the same for the moments
    (§5.1).
29. **The real check's three, in the words she reads** (fix round 4, §5.2, §5.4): `swap_place`'s description and on-the-day's closed-or-full line
    say she switches without asking first (one tap switches back), looks the hours up first when they weren't checked today and she can, and,
    asked what else there is, reads the item, whose other places come first; the description grows 180 characters for it (§5.4), in every
    request. prepare-a-day asks her to give every meal and stop that may have them other places, or to name the ones left without, and why, in
    her closing words (§5.1). The rerun of the cells these words decide (2026-12-02, on the substitute model: plan-ahead-3-real3-report.md),
    clause by clause: **the switch without asking** broke nothing (18 of 18, 0 invalid calls, Koe patched nothing, no new item), but its control
    failed: before the words she switched without asking 6 of 6 in that harness (the real check: 2 of 6), so it can't show they changed
    anything; **"what else"** read the item first in Japanese 3 of 3 (the real check 0 of 3), with no control for that cell; **the hours** were
    looked up before a switch 0 of 6 (the real check 0 of 5); **the closing words** named the stops left without in 0 of the 2 days that had
    any (§5.1, §5.2). The three clauses stay as written, with no second rerun before the merge (the main session's call, 2026-12-02).

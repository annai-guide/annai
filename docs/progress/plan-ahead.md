# Plan ahead, part 1: the spec check and the main session's calls

Detail for the rows "Plan ahead, part 1" to "part 5" in docs/progress.md (read that row first). The spec:
docs/superpowers/specs/2026-11-30-plan-ahead-design.md (6932b3bfc, before its revision). Its check (2026-11-30, RULES'
"Spec check"): a fresh Opus xhigh agent and a Haiku max beside it (machine-only notes: plan-ahead-spec-check-opus.md,
-haiku.md). Both: part 1's shape matches the user's picks and is lean. The user's questions it raised are Q-BF in
docs/progress.md; everything below is the main session's call (2026-11-30), applied in one revision of the spec after
Q-BF's answers, each listed in that revision's Calls to confirm.

## The main session's calls

Taken out of part 1 (additions the user never asked for; RULES #1):
- The driving companion's narration stays as it is on a prepared day (the spec's §8.3 dropped it): "what's along
  the way" is the user's point 6, and they asked to measure request sizes after plan ahead is done.
- A said piece's words stay in the model's transcript, as an offline reminder's do today (the spec's open question 1
  proposed the name only): the user's "measure after the plan ahead is done".
- Say it only in an item's details: none on the Itinerary's rows or Driving's strip, no tappable names on the strip.
- Koe sets no piece (its new flexible items carry none); only Shiori writes pieces.
- Spots stay out of the calendar export (both checks: they are guesses of when the car passes, not appointments).

Fixes the build makes (claims checked against the code by the checks):
- `planned()` is true for a `plan:` watch id today (plan-watches.js:257): a piece's reminder must read as her words
  (not planned), or a Japanese piece is drawn `lang="en"` (talk.js:207).
- A spot already passed stops being "next" once passed (now.js:16-28 keeps it 30 min past its time), for Driving's
  strip, the conversation's Next line, linger's line and "Where are you?" (spots out of the last two).
- A piece that waits for Live's turn to end has a named bound (none exists today: `#otherVoice` only stops a Live
  turn from starting), its number with a reason.
- A piece for another conversation is said once while Live has the voice (halves.js:1338-1344 would send a second
  line), and the told turn's `already_told` never settles a note of Kokoro's in flight (live.js:1891-1898).
- `near`'s accuracy gate is its own number, not the 1 km circle (plan-watches.js:357); `near` is a flag on arrived's
  inside test where that keeps one check path; a fixed item with no place gets one line, not coming-up and start;
  `start` returns its time so the late rule works; a piece of only spaces is no piece (the schema says so).
- A booked stop's row opens the booking's screen (format.js:88): the piece shows there too, or the row opens the item.
- The Itinerary's legs, like Driving's directions, skip spots.
- One form of an item's path (`/trip/plan/…`); the catch-up's page-away drop gets its reason passed in, before
  `#made` (live.js `#endCatchUp`, five callers).
- Spots add no offline-pack parts of their own (the line between stops covers them), or the cost is said.
- The spacing and length numbers in the new skill (spots 2 km apart, 1 km from a stop, 20 to 40 s) rest on `SPOT_M`
  (1000 m, 45 s at 80 km/h, geo.js:58), measured on one real drive before they are relied on; the skill's
  "the day before" widened to any day or drive planned ahead (the user's "before hand").
- Her context on a prepared day: Kokoro's "next in the plan" (context.js:180, 228) and Koe's `<today>` view
  (koe/context.js:63, 71) say which items are spots, so neither half reads a spot as a stop.
- "With the piece under each stop" is drawn as the piece's first sentence (the whole in the details).
- Limit (a)'s entry says what the user approved; "where you are now" for a time piece (under 2 minutes late) is a
  Call to confirm, not part of the approved text.
- "CarPlay or Android Auto": the user confirmed CarPlay only; the entry says CarPlay (Android Auto unverified).
- Offline before part 5, a piece is said in the phone's own voice or shown on a card: the entry says so.

The four limits the user accepted (2026-11-30) are written into docs/limitations.md with part 1's merge, in the words
they approved (changed after the revision from "with the spec's revision": an entry says what the traveller sees, and
until part 1 ships they see none of it; the approvals are kept in docs/progress.md, Q-BD, and the spec's drafts).

## The revision (2026-11-30)

Done by an Opus xhigh agent from the calls above, each Q-BF item written in its recommended form and marked pending
(its report, machine-only: plan-ahead-spec-rev-report.md). Every call landed; where a call left a choice it took the
simpler (spots are no offline-pack stops; a booked stop's piece shows on its booking's details), and the catch-up's
page-away drop reads `this.shown` rather than a reason passed in (it also covers a catch-up that ends hidden). Its
Calls to confirm are the spec's last section, taken as written but one: a piece due while Live's sound plays cuts in
at once by the urgent reminder's path, where the revision waited up to 5 s first (the main session's call: a wait is
new state in the live session, the module most fix rounds landed in, for a rare overlap; no number needed). Read whole
by the main session before any push.

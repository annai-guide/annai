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

## Part 1's build, review and real checks (2026-11-30), as the progress row held it before the merge

agreed 2026-11-30 (the user's design session); first to build ("Pieces first (Recommended)"); spec written (6932b3bfc, docs/superpowers/specs/2026-11-30-plan-ahead-design.md, an Opus xhigh agent, chief's C300; 11 open questions at its end), its spec check done (2026-11-30 04:20 PST: a fresh Opus xhigh agent and a Haiku max; both: the shape matches the picks and is lean); the main session's calls in docs/progress/plan-ahead.md, the user's three questions Q-BF; the spec revised (2026-11-30, an Opus xhigh agent from the calls, then the main session's change and read: docs/progress/plan-ahead.md, "The revision"; each Q-BF item written in its recommended form and marked pending, so an answer is a small edit); built (2026-11-30 07:10 to 08:20 PST on account c, chief's C305: an Opus xhigh builder in worktree plan-ahead-1-next from main 87a4230d6, by its brief, machine-only notes: plan-ahead-1-build-brief.md; e58a1ad6c core, c6fd28859 screens, tests and words, 8980572e9 the conversation's line and the e2e spec, 8521c1bba Driving's scroll and the docs; every row of the spec's list landed; units 7010/7010, 31 new or changed tests fail on main; test/e2e/plan-ahead.spec.js 14/14 in both engines, the §12.2 specs 392 passed with one flaky on main too; size 3745.7 KiB against 3713, +33.0; each Q-BF item in its recommended form in few places, so an answer is a small edit; 18 Calls to confirm in its hand-back, plan-ahead-1-handback.md); final review done 08:25 to 08:41 PST (a Fable high agent, plan-ahead-1-review-fable.md: reaches the goal by the simple route, no way found for a piece to reach a model, the relay or a wake, nothing made out of view, no double with Live; findings unrelated, no design check; and 15 Haiku max slices of the code and tests, ~15 KB each, pa1/review-haiku-*.md); fix round 1 done 08:43 to 09:49 PST (a fresh Sonnet xhigh fixer, plan-ahead-1-fix1-brief.md: 20 items; 95ed97620, 965b3325a, 2b622940b, 20e231df7; each fix with a test that fails without it but one (the arrived set from the collected firings: no state reaches it, a one-line change); check 7023/7023; plan-ahead.spec.js ×3 48/48, with plan.spec.js ×3 240/240, the §12.2 list 364/364, the head's specs 975 passed / 0 failed; size 3754.6 KiB against 3713, main 3712.7; the lessons entry "Whose words a reminder carries is a field of its own, not the prefix of its watch's id"; `aloud` now waits for the voice to begin (`Utterance.started`), with no wait behind other speech); re-reviewed 09:51 to 10:06 PST (an Opus xhigh agent, plan-ahead-1-rereview1-opus.md, and 10 Haiku max slices, pa1/rereview1-haiku-f1-*.md: every item landed, no caller broken); fix round 2 done 10:07 to 10:52 PST (a fresh Sonnet xhigh fixer, plan-ahead-1-fix2-brief.md; 3d02698f3, b82e29a86, 7adba07ec, 5cc34ad6b): the wait taken out (loop.js and speaker.js as at 8521c1bba); `urgent` told again after a catch-up delivers a piece; a turn keeps its model; home's card drops a passed spot; a ride under way in Driving's "other" until it lands (`dayStrip` only); `reminderParts` chooses her words' tag; the skill's two sentences; the slices' tests; check 7024/7024, plan-ahead.spec.js ×3 60/60, the §12.2 list with trips and home-shell 571 passed / 0 failed; size 3754.6 KiB. Left: a piece said again, once, after its item's place changes that day (its spent state is its watch id; reading it by path touches four parts): a Deferred entry at the merge. Re-reviewed 10:54 to 11:18 PST (an Opus xhigh agent, plan-ahead-1-rereview2-opus.md, and 5 Haiku max slices, pa1/rereview2-haiku-f2-*.md): every item landed, no caller broken; the two parts re-review 1 named (the mark, `aloud`) drew nothing new (Q-BF 2 is U180; Q-BH 3 chief's C338). RULES' step back: one part drew findings in every round, Live's side of a piece (`giveWay` and its deferred writes, the told text and its waiting note: the final review's s4 slice, round 1's R3, round 2's P1 (a told text waiting at a close opens a session on the page's return) and P2 (after the merge main's `#say` would hand the told text on), the real check's 32 to 41 s delay): so a fresh design check before any fix there (a Fable high agent from 11:19 PST, plan-ahead-1-live-design-brief.md, built on the merge with main). Beside it, fix round 3a outside that part (a fresh Sonnet xhigh fixer, plan-ahead-1-fix3a-brief.md): the skill's words from the real check (length in words, file names and `list` first, `patch` for an item there, the spacing as a check, say what was written, the Itinerary's own name, where to look, "said once" narrowed), home's card and the Next line after a cold start, the spec's words, the slices' tests. Round 3a done by 11:44 PST (953b54bd3, 149d3fa44, 1ba3a4384, e50848b43): the skill's words (four or five sentences, about 60 to 90 words, Japanese about 150 to 250 characters; `list` first, a short file name, one spot per file, `patch` for an item there; the spacing as a check; say what was written; the Itinerary by the app's own name, pinned to the l10n rows; where to look; "said once" narrowed), live's start tells `urgent` once its plan is loaded (home's card and the Next line after a cold start), the spec's words, the slices' tests; check 7026/7026, five e2e specs 325 passed / 0 failed, size 3755.5 KiB. Its Call 1 (a screen that attaches its listener after reading `passed()` can miss the start's tell; the race-free form awaits live's plan read before reading it, no tell): for round 3b. The design check done 11:19 to 11:56 PST (plan-ahead-1-live-design-fable.md): the cut and the told turn are needed, the waiting isn't; route: the told text into the open session at once or nowhere (`LiveKoe.told`), `Waiting.piece`, the piece in `wake`/`#say`, the "alone" branch, `#cut`'s deferred write and `Turn.modelId` out (round 2's model-name fix reversed: a line a close cuts shows no model name, as on main), a mark on the wait so a session silent to it isn't replaced; the merge takes main's side in its three conflicts; five proposed limits and two sentences are Q-BI. Round 3b from 11:57 PST (an Opus xhigh builder, plan-ahead-1-fix3b-brief.md): main merged in, the route, its ten tests, the race-free reads in place of round 3a's start tell, the spec's words. The skill's second real check, 11:57 to 12:35 PST (a Sonnet xhigh agent, plan-ahead-1-real2-report.md, on round 3a's words): gemini-3-flash-preview on free keys, 3 English + 3 Japanese: no spot pair under the spacing rule (first check: three breaks), 0 time-named files and `list` first in every run, 0 tool errors, every closing names what was written, English length 17 of 17 in range (first check 2 of 21); Japanese still short (median 116 characters, 0 of 15 in the skill's 150 to 250), a direction cue in 6 of 13 Japanese spot pieces; Claude Opus 5.5 through the OpenRouter test key, 1 + 1 (the cap, about US$1.50): length right in both languages, the moved lunch's pieces patched; the local model 2 + 2 mostly right; "now" in 6 of 66 pieces, hours or prices in 8 (Opus and the local model). Step 5 through the user's router not run: reading its key file is refused by a deny rule (the agent stopped there). Round 3b done 11:57 to about 12:44 PST (an Opus xhigh builder, plan-ahead-1-fix3b-handback.md; 5a8ba9b1e the merge of main, taking main's side in the three conflicts; 34e912853 the route; cffc2ba91 its tests; 6b14be040 the race-free reads, round 3a's start tell out; e10ce49e0 an urgent mark whose answer has begun no longer holds the told text (its Call 1, against the report: with GPS on opening the session and a piece cutting her answer, the session was never told and Gemini made the cut answer to its end; the plan-ahead e2e Live test failed in both engines without it); cd774685b the spec and lessons words): check 7079/7079, plan-ahead.spec.js ×3 60/60, nine more specs 368 passed / 1 failed (chromium live-koe:247, no piece involved, 10 of 10 alone), size 3761.6 KiB. The main session's words touch to the skill (cc28b3327): a Japanese floor of 150 characters and five or six sentences, where to look in the first sentence in every language, no word true only on the day written, no opening hours or prices (two pins). From 12:46 PST: the re-review of rounds 3a and 3b, done by 13:05 (an Opus xhigh agent, plan-ahead-1-rereview3-opus.md: ready to merge once the third real check shows the told turn; no code findings; round 3b's Call 1 right (probe B: the told text at 9 ms, the note in flight settled on a silent card before it); nothing reads the removed state; `tripsRead` can't hang; the extra size is the feature's own; RULES' step back: nothing lands again in Live's side, the mark or `aloud`; and 4 Haiku max slices, pa1/rereview3-haiku-r3-*.md: Driving reads `passed()` with no wait, the Itinerary and home's card can miss a tell during their first draw, several of `told()`'s holds pinned by no test (the post-tap floor, the user's pick of 2026-11-12, among them), one more rare shape for Q-BI 1, words); fix round 4 from 13:06 PST (a fresh Sonnet xhigh fixer, plan-ahead-1-fix4-brief.md); done by about 13:40 (9ef6ad355, a58091165, 17c857bd7, 4f916e9bf, 2b6939a7b): Driving waits for live's plan read; the Itinerary reads its piece data last and again on a tell, home's card draws once more on a tell during its first draw; six of `told()`'s holds kept, each pinned by a test (the post-tap floor, the traveller speaking, an urgent note unanswered, a reconnect, no session), five dropped as redundant (`!#s`, `#owed.sent.length`, `#closing`, `#placing.size`, `#rotate`); the words; check 7083/7083, the round's e2e 379 passed / 0 failed, plan-ahead ×3 60/60, size 3763.8 KiB. Re-review from 13:42 PST (an Opus xhigh agent, plan-ahead-1-rereview4-brief.md, on the five dropped holds and the reads, and 2 Haiku max slices): ready to merge (plan-ahead-1-rereview4-opus.md and pa1/rereview4-haiku-r4-*.md: the five removals kept, probed for closing, GoAway and a note placed; the six kept holds each pinned); a last small round from 13:57 PST (a fresh Sonnet xhigh fixer, plan-ahead-1-fix5-brief.md: Driving redraws when a piece fires; a piece gives way only with voice on, so a drive's end doesn't cut her last sentence for nothing; the floor test's second look; two names), then the merge. The third real check, done by 13:29 PST (plan-ahead-1-real3-report.md, 89 sessions on real Gemini 3.8 Live with the default 30 s quiet spell, free keys): the told text reaches the session 2 to 6 ms after the cut (60 of 60; the first check 32 to 41 s), `already_told` 0.40 to 2.33 s after it (median 0.61 s, 54 of 60), nothing of hers over a piece 0 of 89, a waiting note sounds 7 to 47 ms after the piece's last clip with no silent card, no `live-silent` on the tree as built (0 of 63), one connection, the question answered from the piece 88 of 89, two pieces one text turn 7 of 8, no microphone opened 3 of 3, a trigger-opened session told at once 5 of 5, a piece during her answer not told and her answer after it 3 of 3; in 5 of 36 cut runs (mostly Japanese) she went on with the cut story after the piece (never over it): Q-BI 8. The skill's Japanese on gemini-3-flash-preview after the touch: median 160 characters, 19 of 28 in 150 to 250 (second check 0 of 15), a direction cue in 9 of 13 spot pieces, hours or prices 0 of 28, files, `list`, `patch`, spacing and closing held; the 8 pieces with 今も/今は/現在 say a place's lasting state (今も残る), true as written: no change (the main session's reading). The main session's call, kept: no opening hours or prices in a piece (the touch cc28b3327; it replaced "hours you checked say the day you checked them": a piece is said days later, and the second real check found most stated hours undated). The main session's calls in it: item 5's wait for the voice to begin comes out again (the re-review's probe: it settles before the phone's own voice is asked, so on the user's phone it almost never changed the record, while it held the engine's queue up to 10 s per stalled voice; a reversal of part of its own triage of F4; what is recorded as said unheard is Q-BH 3); "Not heard" after a catch-up (the signal sent again once the piece is written); a turn keeps its model's name at a close; home's trip card drops a passed spot; a flight or ride under way is not drawn as passed on Driving's strip (in the strip only: the Next line keeps main's rule for carriers); the language tag chosen inside the shared function; a piece said again when its item's event changes (fixed if small, else Deferred); the skill's "on arriving, for a stop" and "the Itinerary shows each piece's first sentence"; tests and words. Step back noted for the record (the first fix round): the mark and `aloud` drew findings in both rounds; if round 2's review finds more there, a design check asks whether both are needed in this form. The main session's calls in it: a fixed item keeps its "In 15 min" line beside its piece (reverses its own call and the spec's Call 8: that line is the one that reaches a locked phone); a spot not yet passed is over by the rule every item has (its end, or 30 minutes after its start), not at its guessed time; Driving's "behind" is what is over; a time piece 2 minutes late is said on no path; a piece's `aloud` follows a voice that refuses at once; Live's cut keeps Koe's waiting answer; Koe moving an item with a piece is a bigger change; a stored watch never carries `prepared`; arriving still says the item's notes after the piece; the piece's plain words on Say it and the four screens; her words' language tag on the conversation line and Driving's card; "Not heard" never on an all-day piece, read when a day draws; a lessons entry (the spec said none); `over(r, { passed })`; two parts that can go; the CORE line and the skill's words; the tests the slices found weak. Deferred (into the context measurement the user asked for): Kokoro's "next in the plan" counting spots and keeping a passed one. Q-BH holds three proposed limits. The spec's real-model checks (§12.3), 08:25 to 10:56 PST (a Sonnet xhigh agent, plan-ahead-1-real-report.md): the told turn on real Gemini 3.8 Live, 12 runs (English and Japanese): her sound stopped at once and annai said the whole piece 9 of 9, `already_told` and no sound 12 of 12, asked about the spot she answered from the piece 12 of 12, a waiting note of Kokoro's said after it with no silent card 6 of 6; but with her turn cut the told turn reached Gemini only 32.5 to 41.4 s later (9 of 9), as long as the cut story would have run (Gemini isn't told to stop and generates on), so a note for the traveller waits behind it; sending the told text at once (a scratch experiment) gave 0.5 to 2.1 s (4 of 4): for fix round 3. The skill: Gemini 3.5 Flash not run (503 all morning, then every free key's day limit) and Claude Opus 5.5 not run (the Anthropic test key now answers 401 "invalid x-api-key": stopped, as the rule says); on a Flash-class substitute (gemini-3-flash-preview) and a small one (3.5 Flash Lite): spots, places, pieces, language, no invented hours right; pieces too short (3 of 36 in range: "20 to 40 seconds" gives no word count), no file-name rule (Japanese runs patched guessed paths), the 2 km rule broken 3 of 6 runs, the small model twice said the day was ready with nothing written, the replanning skill loaded in 1 of 15 moves: the skill's words for fix round 3, then a re-run on what real models are reachable; then a re-review, the whole e2e and the merge; the four accepted limits go into docs/limitations.md with part 1's merge

# Part 2: the spec check and the main session's calls (2026-11-30)

The spec: docs/superpowers/specs/2026-11-30-plan-ahead-2-moments-design.md (e693b659d, written by an Opus xhigh agent). Its check (RULES'
"Spec check"): a fresh Opus xhigh agent and a Haiku max beside it (machine-only notes: plan-ahead-2-spec-check-opus.md, -haiku.md). Both: lean,
built on parts that exist, its code citations hold; both flag the same three things for the user (Q-BJ in docs/progress.md). The main
session's calls, checked against the code where they rest on it, applied in one revision with Q-BJ written in its recommended forms, marked
pending:

- **An end moment only after the item's arrival fired** (`m.fired('plan:<item>:arrived')`, as late and off-plan already gate,
  plan-watches.js:436, :451; arrived's window ends at the item's end, :341): someone arriving after the planned end isn't told what is next as
  they sit down (both checks).
- **"Next" is the first item at or after the end, worked out when it fires** (as linger does, plan-watches.js:464), not the plan's order: a
  stay with its own end would name the evening before's dinner at check-out (the Opus check).
- **The clock path goes:** an end fires only on a fix inside the place after arrived; no fix, no moment. An item with no place, or GPS off,
  has no end moment (a limitation draft). One rule, and "GPS on with no fresh fix" settled by it.
- **A moment during quiet hours is dropped,** as offline holds nothing: quiet hours mean silence (the spec's fifth draft goes).
- **annai's end line always gives the time to leave** (no 30-minute threshold), with its string; for a next item that is a stay, check-in
  words, never "leave for it" (the user's report of 2026-11-16, plan-watches.js:167-169).
- **`FREE_MIN` re-derived** against the leave reminder's 15 minutes before the time to leave (the Opus check: its reason doesn't hold), or
  dropped if the words give the minutes anyway; the 3 h window gets a reason from how late an end's words are still welcome.
- **Skill text:** history and culture at a visit (point 6, both checks); where to eat when a meal time falls on a drive (setting off); she
  adds a place the traveller picks to the plan, with its place and a rough end, so its moments come (the user's example was a place she
  suggested that day; a skill line, undone by Undo; Calls to confirm); arriving at an airport or station doesn't send them to the new skill's
  early-arrival line.
- **Her core instructions:** no plugin's tool named (`maps_link` is the Go plugin's); "at most three" gets a reason or goes; §7's "no
  context change" worded to what §5.2 changes; the cost arithmetic counts the lookups at arrivals and ends (Kokoro's on-track check kept:
  "make sure everything is still on track").
- **Name what part 1 left to part 2:** a spot with no piece; the time piece's window.
- **The catch-up drop:** on every path or none, the simpler.
- **Kept as the spec has them:** the card for any place she suggests (both checks: it follows "have to ask for card" closer than the agreed
  paragraph); the Quiet personality still says what is next; the existing trigger route to both halves; no new stored field; the log value
  `ended` (a new value in an existing field; a lessons entry only if a design proves wrong); part 1's Deferred entry on a piece said again
  stays its own small change after part 2.

# Part 3: the spec check and the main session's calls (2026-12-01)

The spec (docs/superpowers/specs/2026-12-01-plan-ahead-3-alternatives-design.md, 276e2cdf0) was written 11:07 to 11:28 PST by an Opus xhigh
agent; its check 11:29 to 11:43 PST by a fresh Opus xhigh agent and a Haiku max (machine-only: plan-ahead-3-spec-check-opus.md and -haiku.md).
Both: the shape is the simple one (a list on the item, one swap, one condition on the arrival's spent state, one tool); three claims wrong
against the code. Checked by the main session in the code before taking them: `mergePatch` recurses into objects (src/core/patch.js:27);
`beforeShiori` brings back the version from before her whole run of writes (src/core/plan.js, `beforeShiori`); the arrival window ends at the item's
end (plan-watches.js:369-372); her core instructions say to add a picked place as its own plan item (src/core/agent/instructions.js:22).

## The main session's calls (for the revision)

- **The swap replaces, it doesn't merge** (both checks): one pure `swapped(item, k)` giving the new item (each place field set whole, or
  removed where the alternative has none) written in `ws.update`; no `swapPatch` through `mergePatch` (an address of the old place stayed on
  the new one, and swapping back wasn't exact). A test with an address on the item's place only; "the same file" becomes "the same values".
- **The tap names the entry exactly** (Opus B2): the tap passes its index and the entry as drawn, and the swap refuses when the stored one at
  that index differs; the tool matches by title or place name and refuses, naming them, when more than one matches.
- **Undo after her swap** (Opus B3): the chip after her swap must bring the old place back and keep what she wrote the evening before (today
  it would take back her whole run, the prepare included). The revision finds the smallest fix (say, a swap of hers as a run of its own in
  `beforeShiori`, if the history entry can tell it), or, if none is small, writes it as a known-limitation draft with the fix's cost.
- **A place reached after the item's planned end** (both): stated plainly in §3.3 and the drafts: its piece isn't said (the arrival window
  ends at the item's end, as for any stop), and part 2's end line comes or not by the end's own gate, whose answer is Q-BK 2 on the user's
  card. Draft 1 widened to say both; no window change.
- **`booking` leaves the place fields** (both): the swap is its own inverse without it; the skill gives no booked item alternatives.
- **An alternative needs a place** (Haiku A3): one line in its schema, so a swap never takes the item's place away.
- **Her core instructions** (Opus B5): the "add it as its own plan item" line gains "unless it is one of the item's other places: swap it".
- **The later pieces** (Opus M1, the draft's "the later pieces follow"): one skill line: a piece doesn't name the place of another item that
  has other places.
- **Preview** (Opus M3, the user's "preview it"): each alternative in Other places shows its piece's first sentence (part 1's `brief`), as the
  Itinerary does for the item.
- **The skill: alternatives open at the item's time** (Opus B10); "a clear 'not this one'" for the switch (Haiku C3).
- **Draft 4 narrows** (Haiku A2): her own "next in the plan" not holding an item already begun is the existing Deferred entry "On a prepared
  day, Shiori's own 'next in the plan' …", planned into the context measurement after plan ahead (the user, 2026-11-30: "I expect the context
  for llm also probably need some change"): widened there (Deferred, no question), not fixed in part 3 (one more line in every request,
  where the measurement decides her block). What stays a draft: a Live session open during a tap's swap keeps the old place until it closes.
- **A new draft** (Opus A2): driving to one of the other places without tapping: annai treats it as off the plan (no piece; the off-plan
  nudge in the item's first hour). Written as a draft, not built (noticing an arrival at an alternative is a second arrival rule).
- **Kept as the spec has them:** the swap back is the traveller's Undo, no chip for a tap (the Itinerary's chip is for her changes only, as
  for every change of the traveller's; the toast names where the old place went); notes move with the place (the sentence on a slot note
  corrected: it moves too); `why` and `hours` on the item; "N other places" on a row; the arrival spent per place by exact coordinates, for
  every move (it reverses part 1's "moving it to another place keeps it said", whose text and Deferred entry change with the merge); no
  offline-pack stops; Koe refuses a new item with alternatives; no cap in the format; fixed items get none (a fixed meal is a reservation in
  all but name); the piece-repeat Deferred entry narrowed, as the spec's Open question 2 recommends.
- **Words and tests:** the toast's names (B6), `booking`'s reason gone (B8), a test of a swap within 300 m of where they stand (B9), the
  real check's runs per cell and model named (the free Gemini keys' daily cap; the user's Step key and local models allowed), the four
  languages' words re-read as Japanese and Chinese speakers would say them (the user, 2026-11-14), "did the user ask for it" on each draft,
  `hours.checked` as the trip's local date, the recap's "visited" after a swap (a sentence), part 1 spec's stale live.js line.

## For the user (into docs/progress.md, "Waiting for the user")

Q-BP: how many other places ("plenty", point 4, against the spec's five); whether she switches by herself when told a place is closed or
full; the known-limitation drafts, each its own question, once the revision has settled their words.

## The revision (2026-12-01 11:45 to 11:57 PST)

An Opus xhigh agent (plan-ahead-3-spec-rev-brief.md) wrote the calls into the spec (57.9 to 73.9 KB): `swapped(item, k)` in place of a patch;
the tap names its entry by index and content, the tool refuses an ambiguous name; `booking` out of the place fields; an alternative needs a
place; the core instructions' line; the later-pieces skill line; each alternative's first sentence under Other places; late arrival stated in
§3.3 and draft 1; draft 4 the Live case only, the rest a proposed widening of the Deferred "next in the plan" entry; draft 6 new; Calls to
confirm 16 to 21; the real check at 3 runs a cell on gemini-3-flash-preview and gemini-3.8-live (labelled substitutes if the free cap runs out).
Its Undo finding: no history entry tells her swap from her other writes; the smallest fix is a mark on her swap's log entry (a stored
format's change). The main session's call after it: the same holds on main since part 1 for any change of hers on the day to an item she
prepared, so draft 5 becomes a Deferred entry for every write of hers (her run ends where a new turn of hers began), the next version; part 3
builds the chip as it is. Drafts 1 to 4 and 6 are Q-BP 3 to 7.

## The build and its final review (2026-12-01)

Built 11:59 to 12:41 PST (an Opus xhigh builder, branch plan-ahead-3-next, 03f43e357..f815903af; hand-back plan-ahead-3-handback.md): unit
7182/7182, the five plan e2e specs 155 passed / 1 skipped / 0 failed in both engines, size 3793.3 of 3779 KiB (+14.5, about a quarter of it
comments). Final review 12:43 to 12:56 PST: a Fable high agent (plan-ahead-3-review-fable.md: merge after small fixes; nothing wrong in the
swap, the arrival's spent rule, the end and off-plan gates, the tap's check or offline; own inverse held for 12,288 shapes; a swap by tap, the
page hidden or killed for Maps, then the new place: its piece said) and seven Haiku max slices (plan-ahead-3-review-haiku-*.md, each merge
after small fixes; five saved by the main session from their final messages).

### The main session's calls on the findings (for fix round 1)

Fix now (a fresh Sonnet xhigh fixer, plan-ahead-3-fix1-brief.md):
1. The skill's "In any piece" line reads as barring a place's own name from its piece (Fable 1): scoped to another item's place. Line 11's
   "says it once more, on arriving there" named per case (a spot: within about 1 km; a place taken away: at its start; renamed: on arriving)
   (Fable 1, code-1 F2).
2. Her core instructions' swap sentence: swap_place only for the item of this time; another time's item gets a new item (code-1 F3).
3. Koe's timing guard also refuses when one of the item's other places carries a piece (code-1 F1): a piece written for the planned time.
4. A swap restarts the arrival's time-inside count when the place's coordinates change (tests-live F1, probed: a car moving past a swapped-in
   place 150 m on, after five minutes stopped at the first place, was told it arrived and heard the piece). Tests V1 and C1.
5. An arrival is spent for the place's lat, lng and name (code-1 F4: two stalls in one hall at the same coordinates; the second's arrival
   never came). A rename at the same point then counts as a new place: Q-BP 4's words widen to "moves or is renamed"; the test that pinned the
   rename reversed.
6. The tap names its entry by content (code-3 F1, tests-plan F3): inside the lock, the first entry of equal value (key order ignored, the
   existing `eq` of bookings.js reused) anywhere in the list; refused only when none is, so a list reordered or added to keeps working and the
   toast is true.
7. A tap on an item deleted meanwhile says the screen's own "This isn't on the itinerary" (code-3 F2).
8. on-the-day: switching, a place whose hours weren't checked today has them checked first when she can (code-1 F6).
9. swap_place's description: a place with coordinates gets its arrival and piece (code-2 F1, Fable 2).
10. Tests: her swap's Undo test asserts the write (tests-plan F1); names (tests-plan F2, tests-live F2, tests-rest F2, F3); the held wake sent
    once online (tests-live F3); agent-fresh's Start-fresh test made able to fail (tests-rest F1, its verified form: a 16,000 window and a next
    message); the e2e's offline run with the network cut after the swap (tests-e2e F1 (b)), "no line for the swap" asserted (F2), two comments
    (F3).

Not an issue: an alternative with a name and no coordinates (the format accepts it, as for any item; swapped in, the item has no arrival,
as any item without a point today; the skill asks for coordinates and the real check counts them: revisit if it finds one) (code-2 F1,
tests-rest F5, Fable 2; requiring them in the format would refuse the swap at a closed place whose own place has only a name); an item with no
place carrying alternatives (the skill never writes it; the swap is refused whole) (code-2 F2); Koe's new item with why or hours (Koe never
sees those fields) (code-1 F5); the e2e helpers copied from plan-moments.spec.js (test code, no traveller failure) (tests-e2e F4).

Before the merge: the size budget raised by the feature's bytes (Fable: a trim saves about 1 KiB). Before release: a search of the user's own
trips' plan files for the keys `why`, `hours` and `alternatives` in another shape (Fable 3: the format now checks them; counts only). Done 2026-12-02 (the main session): the check found none of the three keys in the newest backup's plan files or the trace's writes of plan items (the figures are in the machine-only notes); no skill before part 3 asked her for them. Plans written after the trace's last entries aren't checked (a side note's point). If one holds such a key in another shape, a write to that plan file is refused with the format's error naming the field ("…/hours: expected object, got string"), which her tool reads and she can correct; a tap's switch there says nothing was switched. Not an issue (the main session's): no such key in what could be read, and the failure says where it is. (The backup read had no OK of the user's: put to them in docs/progress.md.)
For Q-BP's words when the limitations are written: a swap made before annai registered the first arrival, to a place over 3 km on, can bring
the off-plan wake on the way (main's rule; Fable's note) goes into draft 6 or 1. For the user: Q-BP 8 (notes move with the place).

## The re-review of fix round 1 (2026-12-01)

Fix round 1 13:02 to 13:43 PST (a fresh Sonnet xhigh fixer, plan-ahead-3-fix1-handback.md; c3d1f5c8b..24cce7b37: the ten calls landed, each new
test failing before its fix; unit 7184/7184; the five plan e2e specs 157 passed / 1 skipped; size 3794.9 KiB). Re-reviewed 13:45 to 14:03 PST: an
Opus xhigh agent (plan-ahead-3-rereview1-opus.md: merge after small fixes; all ten calls landed and remove their causes, every caller read, every
changed test fails on the control, 7184/7184 on a copy) and nine Haiku max slices (plan-ahead-3-rereview1-haiku-*.md, each merge after small fixes;
code-1's saved by the main session from its final message).

### The main session's calls (for fix round 2)

Fix now (a fresh Sonnet xhigh fixer, plan-ahead-3-fix2-brief.md):
1. The arrival's time-inside count kept for the same place as the spent rule: its lat, lng and name (tests-3 F1, probed: a rename, or a swap to
   another place at the same point, made as the car drives back through a place it arrived at earlier, re-arms the spent arrival while the count
   from the earlier visit stands, so the new piece is said with no stop). One notion of "the same place" for both; the spec's "a place only renamed
   keeps its count" changes. Tests: the two probes, each with its no-change control.
2. A refused tap's toast true for both causes, the entry gone or changed since the screen was drawn (code-2 F2, code-1 F1, Opus's note): one new
   sentence in the four languages, as people there would say it; the e2e pin.
3. A place with a name and no coordinates (tests-2 F-D, code-2 F1, docs-3 D2, docs-1 F5): the words follow the code, which stays (a piece at the
   item's start where no arrival can fire): prepare-a-day's lines on when a piece is said (a stop is a place with lat and lng; no place, or no lat
   and lng: at its start), swap_place's description (a place with coordinates gets annai's arrival and its piece then; one with only a name, its
   piece at the item's start), the pin and its comment, pieceMoment's comment. The Not-an-issue ruling below gains the piece's clause.
4. The offline e2e (tests-1 F1 and F2, Opus 1, probed: `context.setOffline` stops every request before the stand-in, and annai does try the network
   voice first, failing at once): the voice count after the cut and "nothing asked of the network" go (title, comment, the spec's End-to-end words);
   in their place the page's own requests to the model after the cut are counted (`page.on('request')`, which sees requests that fail) and must be
   none, and navigator.onLine reads false after the cut; the card assertions stay. A comment in the reorder test names the list the swap drew
   (tests-1 F3).
5. The fixed request windows in agent-pdf-refused.test.js made relative to the request's own base (tests-2 F-C, its measured form: the base is the
   same request's estimate with its messages emptied, plus a constant for the conversation; the window set in a model's config read from the first
   request after a first turn; never calibrated from a run with no window), the 4,800 window too; the stale figures in their comments corrected
   (F-A, F-B). Why now: round 2 changes swap_place's description again, which would be a third retune that day (the commits show two on 2026-12-01, 53d08e8b4 and c3d1f5c8b, after the windows were set on 2026-11-22 and 11-23). Test only.
6. Words, each checked against the code: the main spec's "swapped back ... arrives there again too" (docs-2 1, docs-1 F4); the part 3 spec's §2.4
   reason (docs-2 2), its summary and §2.6 still naming the tap's entry by index (docs-4 F1, docs-3 D6), line numbers replaced by function names
   (docs-3 D1), quoted words and a quoted comment the code doesn't hold (D3, D4), review labels out of the running text (D5, docs-1 F3 in
   lessons-full), the first wording's failure marked as a review's reading (docs-4 F4a), "decided on moves" as chief's C375 (F4b), two pointers
   (F5); a spot's piece is not said again when its pin moves, by design (§5.1), so the four documents that say a moved place's piece comes again
   say a meal's or a stop's (docs-1 F1); the limitations entry "A piece said again once when its item gains or loses a place" says only what it
   defers, naming a meal's or a stop's moved place as the known limitation written at the merge, and "renaming" stays out until chief has seen the
   wider words (docs-1 F2, docs-4 F3); prepare-a-day line 11 where it can say A to B to A in one clause (code-1 F3, F4: optional); the real check's
   list gains the drink at another time's item's place (a new item, no swap) and the hours looked up before a switch (docs-4 F2, Opus 2); test
   names (code-1 F7).

Not an issue: the hand-back's empty-name worry (every arrival's name is a string, and '' equals ''; Opus, code-1 F5); A to B to A with B never
reached keeps A spent (the piece was heard at A; code-1 F3); a spot given a place (the skill gives every spot one; code-1 F4); an entry identical
in name and point with another piece (the skill never writes one; code-1 F6). The ruling on a name-only alternative stands, with its piece: swapped
in, its piece is said at the item's start, the rule for any item without a point; the skill asks for coordinates and the real check counts the
places without them.

Deferred to the real check: whether she looks hours up when told "it's full" with on-the-day not loaded (Opus 2); if not, the clause moves into
swap_place's description.

For chief (Q-BP 4's widened words, in docs/progress.md): a name Shiori corrects during the visit says the piece again while they eat (code-1 F2);
the other route, a swap re-arms the arrival and an edit of the place doesn't (one more check in the spent rule), is put beside it.

Outside part 3 (its own row in docs/progress.md, a look first): on a link that reads online but doesn't answer, a spoken line's first sentence
can wait for the network voice's time limit, about 15 s, before it rests (tests-1 F2, by reading; on main for every spoken line).

Step back: this round's one code finding (call 1) is in the arrival's place state, where the final review's code-1 F4 and tests-live F1 were. The
re-review after fix round 2 says whether its findings land there too; if they do, no third round there: a design check of that part first (the
reviewers' candidate: key the arrival by its place).

## The re-review of fix round 2 and the design check (2026-12-01)

Fix round 2 14:04 to 14:32 PST (a fresh Sonnet xhigh fixer, plan-ahead-3-fix2-handback.md; 10a669b01..a2759a411). Re-reviewed 14:33 to about 15:00 PST:
an Opus xhigh agent (plan-ahead-3-rereview2-opus.md: merge as is; the six calls landed; one rare fault, probed, in the arrival's place state again:
a count from before a spent stretch still standing when the place comes back to the one it last counted) and eight Haiku max slices
(plan-ahead-3-rereview2-haiku-*.md, each merge after small fixes, words; code, docs-3 and docs-5 saved by the main session from their final
messages; docs-4 reproduced Opus's fault independently; docs-1 and docs-2 found a name-only place swapped in after its item's start never says its
piece). RULES' step back: every round's code findings sat in the arrival's place state, so no third fix round there: a design check by a fresh Fable
high agent (plan-ahead-3-design-fable.md, 14:45 to 15:13 PST, read-only, probed): the part is needed (an arrival that comes again after a swap is
what makes the swapped-in place speak); the state the findings need can go (every count finding needs a time-inside count that outlives the plan its
watch was worked out from, and a place can change only at a plan load). Its design C2: at every plan load the plan's one-time watches start with no
memory (one line in live.js `#loadPlan`), and `mem.point` goes from `CHECK.arrived`; the place's identity then lives only in `#spent`. Probed:
1102 of 1102 live and plan units; Opus's route and a second (P2: a place changed before any arrival, then driving past the second) both pass, where
Opus's own candidate (A) failed P2.

### The main session's calls (for fix round 3)

The design's answer, taken (C2 over Opus's (A), which leaves P2, and over the exact variant C, three more lines and a second compare of places): the
step back's answer, not a third patch. Its cost, the main session's call, for chief's look (docs/progress.md, Q-BP): a walk-in arrival (no 2-minute
stop) comes up to 5 minutes later when a plan or booking file of the trip, or trip.json, changes during its 5 minutes, and none in an item's last 5
minutes then; a 2-minute stop still arrives at once.

Fix now (a fresh Sonnet xhigh fixer, plan-ahead-3-fix3-brief.md):
1. C2 as the design check gives it, with its tests: P1 with its control, P2, P3 (pinning the cost); the file's twelve tests unchanged; the words of
   Call 23 widened to "at every change to the plan" (spec §3.3 and its table row, lessons-full, lessons, the main spec's arrived bullet,
   `CHECK.arrived`'s comment), and §3.3's sentences on the count (docs-4 F-D) with it.
2. A name-only place swapped in after its item's start says no piece (docs-1 F2, docs-2 F1, the design check; reproduced): the code stays; the words
   stop over-claiming (spec §2.4, swap_place's description, kept short as it is in every request: a place with coordinates gets annai's arrival, its
   piece and the directions; one with only a name gets its piece at the item's start only when it is in place before then; tests-2 F1's directions
   scope in the same sentence); the known limitation is asked (docs/progress.md, Q-BP 9) and written at the merge.
3. Words, each checked against the code: prepare-a-day line 11's end clause and plan-a-trip line 19 ("a stop with an end, once annai saw them arrive
   there") (code F1); the spec's heardPieces and beforeShiori references by function name (docs-3 F1, F4), the stop's reason (F2), Replay's stamps
   row "one per place a day" (F3); Q-BP 2 as chief's C373 in the spec, Calls 23's quote, "not yet decided by chief", the drink check at a time
   before dinner's item starts, the windows' history as the commits show it (docs-5 1 to 5); the offline e2e's "no request to the main model"
   (tests-1 W1); the limitations entry without the spot sentence, "with coordinates" for a meal's or a stop's moved place, lessons-full's rename
   cost as pending chief, the start exception, the part 1 quote (docs-1 F3 to F6); the start piece "within 2 minutes of its start" (main spec, §2.4),
   "none or two", "already given", "the time-inside way to arrive" (docs-2 F2 to F6); draft 2's title naming the switch back, "at once" with the
   2-minute stop, the status line (docs-4 F-A to F-C); the two control comments (tests-2, optional).

Not an issue: a spot's piece not said again when its pin moves (part 1's rule: a 50 m correction near the car would say it twice under a place rule,
probed by the design check; only a meal or a stop carries other places), words only; her core instructions' piece line left as it is (pieceMoment sets
the moment; a change restarts every provider's cache for a rare shape; Opus, tests-2, docs-5 6); a start piece found 2 minutes late is not said (part
1's decided limit (a)), words only. The Japanese toast stays as built (Opus: reads as written in Japanese; docs-3's softer form noted); the native
re-read is owed before the merge. The ruling on a name-only alternative (above, round 1) is narrowed: swapped in before its item's start, its piece is
said at the start; after it, no piece (Q-BP 9).

Outside part 3 (a lead, not probed): Shiori's own at-a-place watch keeps a crossing count by watch id (triggers.js `crossing`); whether an edit
under its id carries a count is unchecked: its own row in docs/progress.md.

Fix round 3 15:16 to 15:35 PST (a fresh Sonnet xhigh fixer, plan-ahead-3-fix3-handback.md; a2759a411..eb8e42850): C2 held as the design check's
report says (one line in `#loadPlan` inside its `if (reminds)` block before `#prune`; `mem.point` gone; P1 and P3 fail on a2759a411, P2 pins the
plan-load line against the variant with `mem.point` removed and no line; the file's twelve tests unchanged); calls 2 and 3 landed (swap_place's
description 7 characters longer; the skills' end clause; every slice's words); unit 7189/7189, the five plan e2e specs 157 passed / 1 skipped,
plan-alternatives three times over 60 of 60; size 3795.5 of 3779 KiB. Its re-review (Opus xhigh and six Haiku max slices, brief
plan-ahead-3-rereview3-brief.md, slices pa3r3-*.diff, ready) waits for account a (chief's C378 mark on account c reached its edge at 15:36 PST).

## The re-review of fix round 3 (2026-12-02)

Re-reviewed 03:05 to about 03:30 PST on account a: an Opus xhigh agent (plan-ahead-3-rereview3-opus.md: merge after small fixes; C2 landed as the
design check gives it and removes the state every count finding needed: tests-live F1, tests-3 F1, round 2's Opus F1 and docs-4 F-E each pass on
the branch and fail without it, probed; every caller of `#loadPlan` read; calls 2 and 3 landed; unit 7010 of 7028 on a copy without scripts/, the 18
the files that import it) and six Haiku max slices (plan-ahead-3-rereview3-haiku-*.md, each merge after small fixes; docs-1, docs-4 and tests saved by
the main session from their final messages). One thing every reader of the cost found, four of them by probe: C2's cost is wider than the main session
put to chief. A walk-in (no 2-minute stop) whose count a plan change restarts gets no arrival at all when they leave within 5 minutes of the change
(the code slice: a note on another item at 12:01:30, out of the circle at 12:04:13, no arrival, no piece, where a2759a411 arrived at 12:03:00), or when
the restarted 5 minutes run past the item's end (no arrival, no piece, no end line: Opus); a run of changes adds up (three changes 3 minutes apart: 9
minutes late); and the restart has more triggers than the words name (a failed read read again, an archive or unarchive, the trip in play changing).

### The main session's calls (for fix round 4)

The cost is a prepared piece lost for a write that has nothing to do with the place, which is something the user asked for not working (RULES: always
worth fixing), and its words drew a finding in every slice that read them. So the design check's own exact variant (its C, set aside by the main
session for three lines): it removes the cost and its trigger lists, and keeps C2's rule that a count never outlives a change of its own place. Not a
new state and not a third patch: the count stays per watch, as now, and is cleared exactly when the place it counts for changes.

Fix now (a fresh Opus xhigh fixer, the trial to 2026-12-08; plan-ahead-3-fix4-brief.md):
1. At a plan load, a one-time plan watch keeps its memory unless its own place (lat, lng and name) differs from the same watch's in the plan loaded
   before, or the trip in play changed (code F1, the design check's C); one place-compare helper, shared with `#spent` (one notion of "the same
   place"). Tests, each failing on eb8e42850 where it should: P3 re-pinned (an unrelated change keeps the walk-in's arrival at 12:03:00); the
   walk-out (a change at 12:03, out at 12:07:30: the arrival as without the change); a change in the item's last 5 minutes (the arrival and the end
   line as without it); P1, P1c, P2, the rename and stall tests and the earlier routes still pass (a swap still restarts the count). Words: §3.3, its
   Calls 23, lessons-full and lessons, the main spec's arrived bullet, the `#loadPlan` comment: the count restarts when the item's place changes; the
   cost paragraph and its trigger lists go (Opus F1, docs-1 F1 and F2, docs-2 F-2 and F-4, docs-3 2, docs-4 F3, code F4).
2. Linger's memory across plan loads pinned by the slice's two routes, a false wake and a missed one (tests F1).
3. Words, each checked against the code: a name-only place's start piece comes when switched to before its start or less than 2 minutes after it
   (swap_place's description, kept short, and its pin; §2.4; §5.4; item 28; the Q-BP 9 text) (docs-2 F-1, docs-4 F1, tests F2, docs-3 3);
   swap_place's coordinates clause holds while the item is on (code F2); the skills' end clause "once annai saw them arrive at it" (code F3, Opus's
   note); "an item with no place, or a place with no lat and lng" (docs-2 F-3); "part 1, §6.1" for "made and logged, not said" (docs-2 F-5); §3.3's
   past tense for the count's old memory and "the count stores no place" (docs-3 1, 4); "on time, at its 2 minutes" and "a patch of the same kind"
   (docs-4 F2); P3's comments and header as re-pinned (tests F3, F4, docs-4 F2).
4. The real check's calls (below, "The real check's calls").

Not an issue: docs-1 F3 (the branch's copy of docs/progress.md lacks Q-BP 4's widening: the merge keeps main's, which has it); docs-3 5 (a route left
unnamed, not a wrong one); the rare reloads (a failed read, an archive, the trip in play flipping between two trips happening at once): under call 1 a
reload with the same place keeps the count, and a trip change starts it again, the safe side; P1c's comment (true at the round's start).

### The real check's calls

The real check on Gemini (2026-12-01 to 12-02 05:18 PST, a Sonnet high agent; plan-ahead-3-real-report.md, machine-only): the named model
(gemini-3-flash-preview) completed 10 of 30 runs ("no output started in time" 29 times, then the free keys' day was spent), so A.1's "second", A.3
and all of part 2's B ran on gemini-3.5-flash-lite only, a labelled substitute (84 runs); Koe · Realtime on gemini-3.8-live. What part 3 does as
designed: `swap_place` never called with a title that isn't there (0 invalid in 18 calls); no second item for a swap (0 of 54); Koe patches nothing
(0 of 24) and every swap in a Koe cell is Kokoro's; the drink case adds an item and leaves dinner (6 of 6, 0 swaps of dinner); no switch to the
stored-closed place (0 of 5); prepare-a-day writes no other place without lat and lng (0 of 18: Q-BP 9's case didn't occur), none on a booked
item or a stay, `why` and dated `hours` on 18 of 18; a day of it: median 11.5 steps, 10.5 look-ups, 68 s, 44K input and 5.0K output tokens.

What fails, each checked against the branch's words (eb8e42850):
- **Told "Nepenthe is full", she offers and asks instead of switching** (substitute 7 swaps in 18 runs; named 0 of 10 complete runs, each "Shall we
  head there instead?"). C373 says she switches and says which; `swap_place`'s description says so ("then switch to the one that fits best and say
  which"), and on-the-day says so too, but on-the-day isn't loaded on this ask (0 of 6). With the item's hours stored and read she switched 5 of 6.
- **Asked what else there is for lunch, in Japanese she looks places up afresh instead of reading the item** (3 of 3; English read it and named its
  three, 3 of 3); one Japanese run then switched "the second one" to a stored place she had never named (her second wasn't stored). Nothing in what
  she always reads says the item's other places come first; she knows they exist only by reading the item (spec §6, by design).
- **No hours look-up before a switch** (0 of 5 swaps; she used the stored hours, each from an earlier date): the spec's own trigger (§5.2: "if she
  doesn't, the clause moves into `swap_place`'s description").
- **prepare-a-day leaves stops without other places** (16 of 24 stops covered; 2 of 6 days stopped after one; 1 to 2 per stop, mean 1.1) and says
  nothing of the ones left out. The count per stop is the user's pick (U197, "Up to five, fewer where fewer are worth going to"), kept; the substitute
  is the weakest model here, and the user's own model (Claude) can't be run (the Anthropic key, 401).

Fix now (fix round 4, with calls 1 to 3):
4. Words in `swap_place`'s description, which she reads on every ask (product text in every request: these clauses are its one allowed growth, about
   35 tokens; count the characters before and after, and keep each clause as short as it reads here): (a) told the planned place is closed or full,
   she switches **without asking first** (one tap switches back) and says which; (b) looking up its hours first when they weren't checked today and
   she can; (c) asked what else there is, she reads the item: its other places come first. The same three in on-the-day's closed-or-full line (it has
   (b) already). prepare-a-day: every meal and every stop where they spend time gets other places, or her closing sentence names the ones left
   without and why. Then, before the merge, **a rerun of the cells these words decide** (a Sonnet high agent, the same harness rebuilt): A.1 typed
   one Shiori and Koe · Chat, "what else" then "the second one" in Japanese and English, A.2b, and A.3 (with the written hours checked by hand against
   the look-up results), on the substitute, and on the named model when it answers (its daily quota returns 00:00 PST).

Not an issue for part 3: the named Realtime swap runs that ended "I couldn't check alternatives right now" (3 of 6): Kokoro on the named model gave no
output in time and Koe said so, true and owed (the substitute answered 6 of 6); the stored hours written without a result found (4 of 18, a lead the
agent's own checker overstated once, Japanese cases unchecked): prepare-a-day already says "Never write hours you didn't find", and the rerun checks
them by hand; a check in the tool that she switches only to a place she named: the cause is the second finding, fixed at its source.

Part 2's rerun (B, on main, substitute only): annai's own end line 24 of 24; the add-on added an idea 17 of 18; Koe's first line at an arrival names
only the wake's words 12 of 12 (real2: meals 22 of 26, sights 4 of 10); no dish or view no tool gave 0 of 6 meals (real2: 8 of 26 views); the
ordinary ask writes a whole item 6 of 6. Failing, for part 2's row (with U195's build, after part 3's merge; not in this round): **no history at a
sight, 0 of 6**, though she searched for it and her results had it in 4 of 4 (on-the-day's "what it is and why it matters" read as what it is);
**where to eat on the drive, 1 of 6** (real2 0 of 10); **the Quiet personality adds an idea at every add-on, 6 of 6**, against its own "Don't
volunteer commentary"; with Koe · Realtime, "no answer within 8 seconds" in 4 of 6 add-on runs (real2: Koe's line 6 of 6; which turn went
unanswered, the told end line, C353's shape, or Kokoro's note, isn't known); and the named model's own rerun, still not done: its "no output
started in time" (29 events) is a look of its own (time to the first words on a free key against annai's 30 s wait).

### The native re-read of part 3's new sentences (2026-12-02)

An Opus xhigh agent, read-only, beside fix round 4 (plan-ahead-3-native-reread.md, machine-only): of the seven new rows in three languages, 8 of 21
proposed changed, all taken by the main session, written by it after fix round 4 lands (through the strings tool, before re-review 4): ja "checked
{0}" 「{0}時点」 (「{0}に確認」 read as a to-do); the refused tap's toast, ja, zh-Hans and zh-Hant, gives the reason and then that nothing changed;
zh-Hans and zh-Hant join the swap toast's two sentences with a comma, as the app's Undo toasts do; zh-Hant "Other places" 「其他選擇」 for 「備選地點」
(the zh-Hant rows were character conversions of zh-Hans, which zh-style.md rules out), with its toast and its plural row to match. A glossary row
for "Other places"; the spec's words table (§4.4) to the rows as written.

For chief: the design's cost put to chief on 2026-12-01 goes with call 1 (nothing to accept); Q-BP 9's words become "2 minutes or more after its
item's start".

Step back: the round's one code finding sits in the arrival's count again, and its answer is the design check's own variant, not a new part. The
re-review of round 4 says whether anything lands there again.

## The re-review of fix round 4 (2026-12-02)

Fix round 4 (a fresh Opus xhigh fixer, 565be4b41..639c4bc02; hand-back plan-ahead-3-fix4-handback.md) landed calls 1 to 4; the main session wrote the
native re-read's rows (e33567908) and the stamp after them (a38610b0f, Opus F1: e33567908 left the stamp stale). Re-reviewed 06:15 to about 06:45
PST: an Opus xhigh agent (plan-ahead-3-rereview4-opus.md: merge after the stamp; variant C as given, re-review 3's cost gone, probed; every caller
and reader read; each new test fails on eb8e42850, mutations checked) and eight Haiku max slices (plan-ahead-3-rereview4-haiku-*.md; six saved by
the main session from their final messages): code merge as is; docs-1, docs-2, docs-3, spec-1, spec-2 and tests-2's tests merge after small
fixes (words); tests-1 and tests-2 not ready on one finding, the same one, each probed: **an arrival count outlives its item's time window**, so
when the item is moved to a later time at the same place (variant C keeps a same-place count, as it should), a drive past the place when the
moved window opens is told as an arrival and its piece is said (tests-2: inside 12:57 to 13:00 without a stop, lunch moved to 17:00, a car
inside the circle at 14:00:00 when the window opens; tests-1: the same with the first fix at 18:28:30, and the evening's real visit then gets no
piece, the arrival spent). `CHECK.arrived` returns before it touches the count while the window is shut (plan-watches.js:442-443), so the count
from 12:57 stands. Opus probed the same shape (its N1) on the merge base before part 3: main does it too; C2 had hidden it by clearing every
count at every load.

### The main session's calls (for fix round 5)

Step back (RULES): the finding lands in the arrival's count again, after the design check's answer. Its state is a count kept outside the window
it counts for, which has no meaning there: the design loses it (the design check's question, "can the design lose the state the findings need",
answered yes), with no new part. Not a second design check: the answer is a removal of state, the step back's own answer.

Fix now (a fresh Opus xhigh fixer, the trial to 2026-12-08; plan-ahead-3-fix5-brief.md):
1. A count can't outlive its window: `CHECK.arrived` starts it over (clears `mem.since`) at a new fix outside the item's arrival window, as it
   does at a new fix outside the circle, so a time move keeps a walk-in's count while the window holds and drops it once outside. Verify
   `now(m)` and `m.newFix` (a catch-up's first look without a fix of now must not clear it), and every reader of `mem.since` (`NEXT.arrived`).
   Not the probes' candidate (compare start and end at the plan load): its cost is a walk-in restarting when its own item's time is nudged as
   they walk in ("push lunch to 12:30"), the cost round 4 removed. A fix with no fix in between (annai away the whole time) arrives on coming back
   by the existing gap rule anyway, by design. Tests: tests-2's two probes (the move at 13:05, and at 12:58:30 while still walking in) and
   tests-1's probe 2, each failing on a38610b0f; P1, P1c, P2, P3, the walk-out, the last 5 minutes, linger, rename and stall still pass.
   Words: §3.3 and its Calls 23, the main spec's arrived bullet, lessons-full and lessons: the count is time inside the place and its window.
2. Pin a booking write and a trip.json write during a walk-in (spec-1 F2): the count is kept, as by reading.
3. Words, each checked against the code: the restart conditions named whole wherever the count's rule is told (its own place changed, the watch
   is new, the trip in play changed: another trip, a trip archived and back, or a new conversation opened, docs-1 F4), so no "and only then",
   "Nothing else" or bare place clause (docs-2 F1, spec-1 F1, spec-2 F2 and F3, docs-1 F1's sentence at lessons-full 1215 and spec 321 and 335,
   docs-3 F2's "no such cost": "no cost from a change elsewhere in the plan"); lessons-full 1212's time clause (docs-1 F2); "the time-inside
   count (`mem.since`) stores no place" (spec-1 F3); the arrival window for an item with no end, 3 hours after its start, in the spec (§3.3,
   §5.4, item 28) and lessons-full (docs-1 F3a, docs-3 F1, spec-2 F1); `swap_place`'s description keeps "before the item's end" (an item with no
   end swapped more than 3 hours after its start is rare, and every request pays for the clause); the part 1 quotation at lessons-full 1214 to the
   part 1 spec's words now, or no quotation marks (docs-1 F3b); item 29's "every meal and stop it may other places" (docs-3 F4); cut "her closing
   words said nothing of the rest" (no source: spec-1 F5a); "a fresh reader of each language" to what ran, one Opus agent reading all three
   (spec-1 F5b); test titles for the restart rule, linger's "or not", the shadowing `lunch` in test C (tests-2 F2 to F4).
4. The refused swap's toast says in English too that nothing was switched (docs-3 F3, spec-1 F4: "That place has changed" alone can read as a
   success): the English gains it, its new key carries the three translations as they are (they say it already), the e2e pin follows.
5. The rerun's calls (below, "The rerun's calls"), if any.

Not an issue: docs-1 F1 (a deleted and restored item says its arrival again): wrong, `#recallPlan` brings the firing back from the log at each
reminding load (live.js:1288, 1327; haiku-code probed it: one arrival); haiku-code finding 1 (a place taken away and given back unchanged gets no
second arrival): they heard its piece there already, and it stays in the item's details; "by 2 minutes after" in `swap_place`'s description
(spec-2 F4, tests-2 F5, haiku-code W4): exact to the look's second (Opus probed 12:01:55 said, 12:02:05 not); haiku-code W2 and tests-1 F-2 (the
pick clause names no item; one sentence joins both triggers): the drink cell of the rerun decides (her core instructions send a pick of another
time's item to a new item); Opus N2 (the trip check in `was` and `!w.repeat` are redundant): kept, each states the rule where it is read; the
corrupt-file restart (a stored item that isn't JSON drops its count for one load): annai writes valid JSON; tests-1's name-only end line: no end
line for a place with no point is part 2's gate, and the skill's "an item with a place" is read by her only.

### The rerun's calls

The rerun on Gemini of the cells call 4 decides (2026-12-02 06:15 to 07:45 PST, a Sonnet high agent; plan-ahead-3-real3-report.md,
machine-only; head 639c4bc02, the control on eb8e42850; the substitute gemini-3.5-flash-lite, Koe · Realtime on gemini-3.8-live; the named
model 0 of 14 runs complete: 503s, no output in time, then the free keys' day). **The control failed: on eb8e42850, before the new words, told
"Nepenthe is full" she switched 6 of 6 in this harness** (the real check: 2 of 6, 7 of 18 over its cell), and two probes on that tree (bare
other places; a fix of now) switched 4 of 4. So the rerun shows the words break nothing; it can't show they changed anything. At the head:
switched without asking 18 of 18 (one Shiori, Koe · Chat, Realtime), 0 invalid, Koe patched nothing, no new item; "what else" read the item
first 6 of 6 (Japanese 3 of 3, the real check 0 of 3, a different harness and no control for this cell) and switched to the second she named
6 of 6; no hours look-up before a switch 0 of 6 (the real check 0 of 5), never the place stored closed (0 of 6); the drink adds an item 6 of 6,
dinner swapped 0; prepare-a-day covers 21 of 24 stops (an earlier batch on the same code 14 of 24: 35 of 48 pooled), her closing sentence names
the gaps 0 of 2, nothing on a booked item or the stay, nothing without lat and lng; written hours not in that run's results 13 of 49, 4 more
partial (the real check: 10 of 42): no look-up for that place, a neighbour's or a park system's hours moved across, hours made up for the booked
dinner and the stay; one day dated its hours the prepared day, not the look-up's (the skill says today's date).

5. The three clauses stay as written (each in every request, 910 characters): no second rerun before the merge. Reproducing the real check's
   offers needs its own harness, and the user's own model (Claude) can't run (the test key answers 401, U80). Words for round 5: the spec's
   hours look-up (§5.2, "She looks it up first when she can") and wherever it is told as what she does says what is measured: she is asked
   to; on the substitute she switched on the stored hours, 0 look-ups in 11 switches over both runs, and never to the place stored closed
   (0 of 11).

Not an issue: haiku-code W2 and tests-1 F-2 (the pick clause names no item): the drink cell holds on round 4's words, 6 of 6, dinner swapped 0;
Realtime en 1, Kokoro's line after the write offered the place it had switched to ("How about Big Sur Bakery?"; 1 of 3): the switch is made and
shown, and a yes changes nothing; the prepare-a-day gaps and their unnamed closing sentence: the Itinerary shows which stops have other places
(the traveller's preview), U197 allows fewer, and the words are read on the user's model; the one day's hours dated the prepared day: the skill
says today's date, once in 12 days on the substitute.

Open, measured on the user's own model before any fix (RULES: test the real thing first): written hours that her results don't give (27% on the
substitute, the weakest model here; prepare-a-day already says "Never write hours you didn't find"). When the Anthropic test key answers (U80),
or on the named model with U195's rerun: the hand-check again; if Claude does it too, a question for the user on what the item's hours line
claims. Also for that rerun: whether the clauses move the named model, which offered and asked 10 of 10 in the real check.

Measured on the user's own model, 2026-12-21 (a Sonnet xhigh agent; 14 runs on Claude Opus 5.5 at level medium, on main 6256a3c6a, about $4.81 by annai's estimate; report .superpowers/briefs/pa3-claude-report.md, machine-only): **written hours outside her results 0 of 48** in the 4 day runs that finished (3 English, 1 Japanese), each read by hand against that run's own look-up results (the first-pass checker flagged 10, all found by hand); none on the booked dinner or the stay; 48 of 48 dated the look-up's day. So Claude doesn't do what the substitute did, and no question for the user on what an item's hours line claims (4 runs, one Japanese, on a made-up day). Stops with other places 16 of 16. "Nepenthe is full": `swap_place` 4 of 4 without asking, saying which (one Shiori 2, Koe · Chat with Kokoro 2, Koe patching nothing); hours looked up before a switch 2 of 2, never to the place stored closed (0 of 2); "what else" read the item first and switched to the second named 3 of 3 (Japanese 1 of 1). The check set web search to annai's own providers: with the default (auto) Claude's own search answers and its results reach the model encrypted, so a hand-check can't be made there. Found: the write step passed annai's 30 s wait for its first output in 1 of 5 day runs (the turn failed, nothing written), and `patch` refused `changes` as a JSON string 2 of 22 times (retried): both rows in docs/progress.md.

## The re-review of fix round 5 (2026-12-02)

Fix round 5 (a fresh Opus xhigh fixer, b4bc73bd6..2ff9a7963; hand-back plan-ahead-3-fix5-handback.md) landed calls 1 to 5: a new fix
outside the item's arrival window starts the count over (its two tests failing on a38610b0f), a booking and a trip.json write during a walk-in
pinned, the words, the refused toast's English with a new key. Re-reviewed 08:13 to about 08:45 PST: an Opus xhigh agent
(plan-ahead-3-rereview5-opus.md: merge after small fixes; probed) and six Haiku max slices (plan-ahead-3-rereview5-haiku-*.md, saved by the
main session from their final messages): spec-1 and spec-2 merge after small fixes; code, tests, docs-1 and docs-2 not ready, on the same
finding, probed by five of the seven: **with no fix of now between the old window's close and the moved window** (annai on screen with GPS
silent, GPS switched off and on, or annai away with its first fix more than 15 s after coming back), **the count still outlives its window**,
and the drive past at the moved window is told as an arrival with its piece; round 5's clear has a cost of its own too (lunch moved off them and
Undone while they walk in restarts the walk-in). The candidates offered each cover a different subset of the shapes; haiku-spec-2 found that on
main the traveller's own stop and the gap rule give the same arrival after such a stretch. The whole e2e on 2ff9a7963: 2328 passed / 26 skipped /
6 failed, all six in timeline.spec.js (456, 1316, 1404, both engines), failing on main too today: their seeded chats a fixed number of days back
straddle a month boundary since 2026-12-01, so no month folds (a test fix on its own branch, timeline-dates-next).

### The main session's calls (for fix round 6)

Step back (RULES): the count's third round after the first design check, and the main session's own answer after round 4 (a removal of state,
no fresh check) didn't hold. So no fix round on the count's code until a fresh design check answers (design check 2, a Fable high agent,
read-only, from about 08:47 PST; brief plan-ahead-3-design2-brief.md, report plan-ahead-3-design2-fable.md): is the count needed, is its memory
across plan loads, and which of the candidates, or one simpler, loses the state. Fix round 6 then takes its answer with the words below.

Fix now (the words and tests that stand whatever the design's answer):
1. The stay's window: "3 hours after its start when it has none" is wrong for a stay, whose window runs to its booking's check-out
   (plan-watches.js:193-196): say so wherever the window is told (spec §3.3, §5.4, Calls 5 and 28, lessons-full, the main spec's arrived
   bullet) (spec-1 F1, docs-1 F1, docs-2 F3, spec-2 W1).
2. The restart rule named whole where it is still partial: lessons.md's one line (docs-1 F3) and `CHECK.arrived`'s comment (haiku-code F3);
   "outside the circle" is "outside the circle, or too inaccurate to place inside it" (docs-2 F4: `inside`'s accuracy test; the behaviour is
   kept: such a fix can't say they are inside); the trip in play also changes by the clock (a trip's dates ending at midnight), and the stop
   carries over a plan change within one trip only (docs-2 F5).
3. Every sentence that says a count can't outlive its window (the comment, lessons-full, lessons, spec §3.3 and Calls 23, the main spec's
   bullet) says what the design's answer builds (haiku-code F2, spec-2 W4, docs-1 F2 (ii)).
4. lessons-full's "main did the same, hidden while every load started the count over": main did the same; round 3's every-load restart hid it
   on the branch (docs-1 F4).
5. The rerun's figures per run, not pooled: "0 of 5 in the real check (plan-ahead-3-real-report.md), 0 of 6 in the rerun with the description's
   clause" (spec-1 F3, spec-2 W3); Calls 29 gives each clause's result (the switch: nothing broken, the control failed; "what else": read first
   in Japanese 3 of 3, no control; the hours: 0 of 6; the closing sentence: 0 of 2), not "the words break nothing" (spec-2 W2); Calls 27 quotes
   prepare-a-day's line as it is now (spec-2 W3); spec line 366's live.js line (spec-1 F4).
6. Tests: test #13's title "a walk in across the diner", #9's title names its stop half, #10's comment, the file's header names the window rule
   (haiku-tests N1 to N4); and a pin that a look with no fix of now (a short glance away during a walk-in, a catch-up's first look) keeps the
   count, unless the design's answer changes that rule (Opus F1, haiku-tests F2: mutant C passes 1110).

Not an issue: haiku-code F5 (zh-Hant 清單 in the refused toast): the native re-read chose it, and this round didn't change it; docs-2 F2 (one fix
inside, then GPS silent: an arrival 5 minutes later from a fix up to 10 minutes old): main's design for a walk-in whose GPS goes quiet indoors,
the reason a fix stays now for 10 minutes; a car would need to lose GPS right at the place; design check 2 may weigh it with its option (e);
Opus's "outside the round" (a position from before the lock firing an arrival, on main): the Deferred entry "A position from before the phone
was locked can still count as where the traveller is now, after coming back" names it already; docs-1's Calls 2 (the renamed-place words): the
re-review brief's "decided with chief" was the main session's error, the lesson's "pending" is right (Q-BP 4's wider words, for chief's look).
The fixer's Calls to confirm 1 to 4 taken as built (the toast's "so nothing was switched", "outside the trip's dates", the push-lunch pin, the
edits no call named); its 5 goes to design check 2.

### Design check 2 and the main session's calls (2026-12-02)

Design check 2 done (a Fable high agent, read-only, about 08:47 to 09:50 PST; report .superpowers/briefs/plan-ahead-3-design2-fable.md, its
scratch tools with the recommended diff, the probes and ten tests kept in the session's scratch). It drove the whole live engine through the
tests' kit on main, the branch and five variants, 28 probes. Its answers:
- **The count is needed, and so is its memory across plan loads.** Without it (option f, run) a traveller who walks round a place with annai in
  front and never holds still within 100 m for 2 minutes, or sits still with fixes jumping more than 100 m, gets no arrival: no piece by itself,
  no arrival wake, no end add-on; the user was told this way to arrive in Q-BK 2's text. Put back an every-load reset and three of the file's
  tests fail.
- **The design can lose the state the findings need.** Every finding since the first check needed a count that claims time annai didn't see
  (round 4's across a closed window, round 5's across a stretch with no fix). Its option (e): **the time inside holds nothing of the item's time,
  and holds only while annai keeps seeing them**: it starts over at a fix outside the circle (or too vague to place inside it), at a plan load
  that changes the place (as built), and at the first fix after annai had lost them (no fix for more than `FRESH_MS`, 10 minutes, the number
  live mode already has for "does a position still say where they are", or GPS switched off and on, which drops the fix); round 5's clear at a
  fix outside the window goes; the window is read where the count is read (it gates the arrival, and the five minutes count from its opening).
  Probed: it removes A2/S1, B4, B6, P2, GPS off and on, Opus's 3b (no plan change at all), the evening's real visit losing its arrival, and
  round 5's Undo cost; B5 stays the gap rule's, as designed and told. (a) removes none (its premise holds for B5 only); (b) leaves B6 and 3b and
  the Undo cost; (c) leaves P2 and 3b; (d) breaks a short look away; (f) drops what the user was told. 1110 live and plan unit tests pass on (e)
  unchanged; seven of its ten tests fail on 2ff9a7963, three guard the edges (a 59 s look away and 8 minutes away keep the count; the moved
  window's opening counts the five minutes).
- **Its cost, measured:** after more than 10 minutes with no fix where the gap rule doesn't apply, a walk-in under 5 minutes old starts over at
  the first fix back: a real stay is then arrived 2 minutes after it when seated (the stop) or 5 when walking, where the branch arrived at once;
  if they leave or the item ends inside those minutes, no arrival. Two reviewer claims the engine doesn't bear out: haiku-docs-2's P2 and F2 as
  written are arrived by the stop at 2 minutes on every variant; haiku-spec-2's "the count is not what fires it" holds only with the car's first
  fix within 100 m of the walker's last stop.

The main session's calls:
1. **Option (e) is the design's answer**, built by fix round 6 as the check wrote it (live.js: one `fresh(f, now)` read by `#moment` and
   `#onFix`, `lost` on the Moment; triggers.js: `lost?` in the Moment's type; plan-watches.js: `CHECK.arrived`'s first lines and one
   `insideSince` helper read by `long` and `NEXT.arrived`), over (c) (three lines, but its residue is the same kind as round 5's) and over the
   leaner form without the window at the count's read (it arrives a car creeping through the circle as the window opens). Not a question for
   the user: it drops nothing they asked for and stays inside what Q-BK 2's text told them. If a re-review after round 6 finds the count again,
   fixing stops and (f) goes to the user (the check's draft question is in its report).
2. **The cost is the design's**, stated whole in §3.3 (no known limitation: annai can't know they stayed through a stretch it didn't see).
3. **The stop's own bridging** (the first fix back within 100 m of where they last stopped keeps that stop, however long ago; on main, every
   variant): Not an issue. It is the evidence the stop exists to read, and linger and Shiori's own arrived watch need it across time away.
4. **Words:** the rule said whole once in §3.3 with the three ways to arrive; Calls 23's "is not told it arrived" scoped to "is not arrived by
   its time inside" (the gap rule, the stop and a fix under 10 minutes old can still arrive a drive past, by design, on main); §8's numbers
   gain `FRESH_MS` reused, with its reason; the branch's 2026-12-01 lesson (lessons.md, lessons-full) rewritten to what is built, its lesson the
   check's: a duration kept as a start time claims everything between then and now; bound it by how long one reading stands for the present,
   the freshness the reader already has, not by each thing that could have changed meanwhile. One entry, not a second one.
5. **Call 6's pin** (a look with no fix of now keeps the count) becomes the check's K1 and K2a; the two titles that name round 5's mechanism get
   new words.
6. **Shiori's `dwell` watch** keeps the same kind of count (`crossing`, triggers.js) with no such bound: widened into its existing row in
   docs/progress.md (a look first, outside part 3).
7. The one timeout the check saw in an untouched copy under load (agent-moments.test.js:289; 3 of 3 alone): Not an issue unless round 6's
   check meets it again.

## The re-review of fix round 6 (2026-12-02)

Fix round 6 (a fresh Opus xhigh fixer, 876cdc6cb..3fbc11a7d; hand-back plan-ahead-3-fix6-handback.md) built design check 2's option (e) and
calls 1 to 6. Re-reviewed about 10:19 to 10:45 PST: an Opus xhigh agent (plan-ahead-3-rereview6-opus.md: merge after small fixes, both words;
probed) and seven Haiku max slices (plan-ahead-3-rereview6-haiku-*.md, five saved by the main session from their final messages): code merge as
is; tests, docs-1, docs-2, spec-1, spec-2 and spec-3 merge after small fixes. The design's answer landed as written (every reader and writer of
`mem.since` and `m.lost` read by three; seven tests failing on 2ff9a7963, the three guards failing under their mutations, rerun by Opus and two
slices). **No finding lands in the count again**: each count finding is the wording of the design's decided rules, or older behaviour. So no
step back; one last pass on words and one test.

### The main session's calls (for fix round 7, words and one test)

Fix now:
1. **The rule said exactly**, once in §3.3 and the same wherever told (In short, §8, Calls 23, the main spec's arrived bullet, lessons,
   lessons-full, `CHECK.arrived`'s comment, the test file's header, among others): the time inside holds across a silence of up to 10 minutes (a fix stands
   for `FRESH_MS`; "without a break" is not "no silence"); it starts over at a new fix outside the circle or too inaccurate to place inside it,
   at the first fix after more than 10 minutes with none (exactly 10 keeps it), at the first fix after none at all (a page start, or annai's
   GPS switched off and on, at any length), and at a plan load that changes the place, makes the watch new or changes the trip in play (the
   trip's dates ending and something else taking the play); after a restart it starts at the next new fix inside; a place the traveller typed
   (offered only with GPS refused or unavailable) stands as where they are until a GPS fix replaces it, so no gap after it restarts the count;
   the five minutes count from the later of the first fix inside and the window's opening (Opus F2; docs-2 F2 to F8; docs-1 F1; spec-1 F4;
   spec-2 S1's words; spec-3 2; tests 4).
2. **The cost said exactly** (§3.3, Calls 23, the main spec, lessons-full's Changed): with annai on screen and the GPS silent a walk-in still
   arrives at 5 minutes (the clock looks; its last fix stands 10 minutes); the cost is a walk-in not yet 5 minutes old when annai last had
   them, after more than 10 minutes with no fix where the gap rule doesn't arrive them (annai away, its first fix back more than 15 s after),
   or after GPS switched off and on at any length; a first fix back within 100 m of the last stop still arrives at that fix (the stop)
   (Opus F1, docs-2 F1, spec-3 1, spec-1 F3).
3. **What stays by design, scoped** (§3.3, Calls 23): the gap rule (a first fix inside within 15 s of coming back after 2 minutes or more away)
   and the stop's bridging, both as on main; a fix under 10 minutes old is the time inside holding across a short silence, not a way past it;
   "is not arrived by its time inside" holds after more than 10 minutes with no fix (spec-1 F1, Opus F2, docs-2 F5).
4. **The stay's window**: to its booking's check-out when that is a lodging booking whose check-out is after the item's start, else 3 hours
   after the start, in §3.3 and its table row, §5.4, Calls 5 and the main spec (docs-2 F9, spec-2 S2, spec-1 F5).
5. The lesson's general clause names off-plan and ended beside near and start, spent for the item whatever its time (docs-1 F2).
6. Calls 25's 137 is 136; §5.4's "177" recounted; Calls 26 names the item's own piece too (koe/tools.js:43-44); line 294 cites
   plan-watches.js:153 beside 160 (spec-3 3 and 4, spec-2 S4, spec-1 F6).
7. **The hours line** (§5.2, Calls 27): the look-up it asks for didn't fire in 11 of 11 switches on the substitute model (5 in the real check,
   6 in the rerun, a different harness on round 4's head whose control didn't reproduce the real check); say it is open, read on the user's own
   model with the hours hand-check (the U195 row), not a measured result (spec-2 S3).
8. **Tests:** the short GPS switch-off pin (haiku-tests 1's test, Opus F1's gap: N1b's hour-long switch-off holds by the 10-minute rule alone),
   failing on 2ff9a7963 and with "GPS off keeps the last fix"; the comment at 373-374 (the count ends at the first fix after a long gap, or at
   the window's opening) and at 379 ("from where the walk last was") (haiku-tests 2 and 3).

Not an issue:
- A typed place stands until GPS replaces it (spec-2 S1's question, docs-1's Calls 4, docs-2 F3 (b), spec-3's Calls 1): on main since the
  engine's first commit; offered only with GPS refused or unavailable, where it is the traveller's own word for where they are and annai has
  nothing else; arrivals off it are what they told annai. Words only (call 1).
- An arrival from a fix up to 10 minutes old with the GPS silent and annai on screen (spec-1 F2): ruled at round 5 (docs-2 F2), main's design
  for a walk-in whose GPS goes quiet indoors; the traveller was inside the place; no new evidence.
- A restart at a plan load starts at the next new fix (docs-2 F8): one reading's delay with GPS working; words only (call 1).
- A moved end doesn't re-arm "ended" (docs-1's Calls 2): part 2's rule (an end spent per item); the next item's leave and late reminders follow
  the moved time, so what is next still comes; words only (call 5).
- A reading delivered more than 10 minutes after its stamp (haiku-code's watch-out 1): the shipped sensor stamps the processing time.
- An item whose place takes its name from the title, renamed during a walk-in (haiku-code's watch-out 3): a later arrival, never an early one.

Outside part 3: Shiori's dwell watch keeps its visit's start across a stretch with no fix (docs-1 F3, probed on the branch's triggers.js: a
"20 minutes here" fires at the first fix back after 50 minutes unseen; on main): its row in docs/progress.md, now confirmed, with the fix named
(`crossing` restarts the visit at `m.lost`) for its own small change after part 3's merge.

Then: fix round 7 (a fresh Opus xhigh fixer), the words re-read by Haiku max, the whole e2e on the branch with main merged in, the merge.

## The re-read of fix round 7 (2026-12-02)

An Opus xhigh agent and six Haiku max slices (11:10 to about 11:40 PST, brief .superpowers/briefs/plan-ahead-3-reread7-brief.md; reports
plan-ahead-3-reread7-*.md), on the branch at 2ae498abb, already merged into main (b6586ec69). Opus: merge after one word fix; spec-2: not merge as is (S, about behaviour, kept as built; W1 and F, words); the other slices: merge after word fixes. No finding asks for a change to the count: spec-2's S is about its behaviour (the 2-minute stop counted by the clock across a silence, on main before part 3), kept as built (below); the rest are the words for what the code does, so no step back. The main session's
words on main (9f2b272ac and the commit after it), to be re-read by a Haiku max agent:

- The cost's one edge (docs-1 F1, docs-2 F1, spec-3 F1, Opus F2, spec-2 S): "none on screen with the GPS silent" holds while the last fix
  inside still stands; someone already inside as the window opens is arrived there by a stop of 2 minutes or more, or at their 5 minutes
  from the opening, only while that fix stands, and with no fix for more than 10 minutes by then nothing comes until the first fix back, as in
  fix round 5. docs-2's "more than 5 minutes" was wrong (Opus's and spec-3's probes: a stop arrives them at the opening while their last fix is up to 10 minutes old).
- spec-2 S, the main session's call, its option (a): the 2-minute stop counts by the clock across a silence while the last fix stands (on main since before part 3; a phone at rest sends few fixes, the main session's reading, not measured), so a quiet walk-in can arrive at its stop before its 5 minutes; the words say
  so (§3.3's window paragraph and cost). Option (b), the stop's age from the last fix's time, not taken: it would change an arrival rule that
  isn't this part's, for a phone that is still.
- The stop's bridging (Opus F1, spec-1 F1 and F4, spec-3 F2, docs-2 F3, docs-1 M2): the first fix back inside the circle within 100 m (or its
  accuracy, when that is more) of a stop of 2 minutes or more inside it; the stop is kept through any silence while GPS stays on, off screen
  too, and not across a page start or GPS switched off (`CHECK.arrived`'s comment too: code F1).
- A typed place is dropped by a page start or GPS switched off, as any fix (spec-1 F5); the gap rule needs 2 minutes or more away (spec-1 F2);
  "a fix 10 minutes old or less" (spec-1 F3); "each time from the first fix inside from then on" (docs-1 F2); the end gate's "one made at the
  first place is one" (spec-1 F6); re-review 4's count "outlived its window's close" (docs-1 F3); `whatever the item's time or place` in the
  lesson (docs-2 F2); docs/plugins.md's reason (docs-1 F4); docs-2 F4's "2 minutes after that fix"; the stay's window "its lodging booking's
  check-out when that is after the item's start" (spec-2 W1, everywhere it was told); §7 out of item 1's list (spec-2 F); where the hours
  check is read again (spec-3 F3: the user's own model once the test key answers, or the named model in U195's rerun); the test comment over
  the car routes and the new test's title, "for 85 seconds" (code F2, F3).

Not an issue (the main session's): spec-3's call on a place Shiori takes away 2 minutes or more after the start (no piece): part 1's late rule,
on main since part 1 (the piece waits in its details with Say it; Q-BP 9 stays on swaps); spec-2 W2 ("one more than `FRESH_MS` older" is
exact); the description's "by 2 minutes after" (ruled after re-review 4, in the calls for fix round 5: exact to the look's second).

## The re-read of round 7's words pass (2026-12-02)

Five Haiku max slices (reports in by 11:52 PST, brief .superpowers/briefs/plan-ahead-3-words7-reread-brief.md; reports
plan-ahead-3-words7-reread-s1.md to -s5.md) on main at 66498a32e. s4: as is; the others: word fixes; none about the code's behaviour. The main
session's words on main (the commit after d5c4052b6):

- The 2-minute stop after a restart runs from when their stop began, not from the first fix back (s1 F2): "2 minutes after their stop began (a stop annai kept through the silence counts too), or 5 minutes after that fix while they walk about", in §3.3, the main spec and lessons-full (the kept stop's clause from the next re-read's slice c F1, probed: with GPS on through the silence, a first fix back within 100 m of the stop arrives them at once).
- Someone inside as the window opens is arrived at the opening only by a stop 2 minutes old or more by then, or by the gap rule on coming back to annai then (s3 F1, probed; slice c F9); the gap rule's miss is "no first fix back inside within 15 seconds of annai coming back after 2 minutes or more away" (s3 F2, probed: a first fix back outside the circle starts the count over; the next re-read's slices a and b, probed: an inside fix after an outside first one doesn't arrive them by the gap rule, nor does a first fix back after under 2 minutes away), in §3.3,
  Calls 23 and lessons-full (the main spec already said so).
- "A GPS fix older than 10 minutes places no one" and "as a GPS fix stands for `FRESH_MS`": a place given by hand never ages (s5 F1, probed).
- `CHECK.arrived`'s comment: the stop arrives them at a fix of now inside the circle (s5 F2, probed: a stop with the GPS silent past 10
  minutes waits for the first fix back).
- A place given by hand is dropped by a page start or GPS switched off, in the lesson's line and lessons-full's Lesson (s1 F3, s2 F4); the
  plugins sentence of lessons-full's API change (s1 F1: a plugin's trigger type is handed the Moment, `lost` included); In short's restart at a
  fix "too inaccurate to place inside" (s4 note 2).
- This file's round-7 section: the step-back sentence names spec-2's S as about behaviour (s2 F2); the ruling's round (s2 F1); the places
  list "among others" (s2 F6); the at-rest reading marked unmeasured (s2 F7); "while their last fix is up to 10 minutes old" (s5's note).

Not an issue (the main session's): the earlier calls lists above keep the words of their round (s2 F3: they are the record of those calls; the
current words are the spec's); spec-2's S, the 2-minute stop counted by the clock while the last fix stands, is the arrival it should be (annai can't tell a stop from a silence, and keeps the stop through one while GPS stays on as it keeps the count up to 10 minutes: §3.3, "What stays"; slice c F8), not a cost; a place given by hand says a spot's piece within its circle (s3's note: it is where they
are, the arrival's reading too; the end's gate leaves it out because an end needs to know they are still there); "at the opening" means the
first look at or after it (s4 note 1: the clock looks every minute on screen). Put to chief (docs/progress.md, "Waiting for the user"): the
cost of design check 2's option (e), written as "the design's" and "no known limitation" since round 6 (s2 F5; docs-1 and docs-2 of round
7 asked the same).

## The re-read of the last words (2026-12-02)

Three Haiku max slices (reports in by 12:10 PST, brief .superpowers/briefs/plan-ahead-3-words7b-reread-brief.md; reports
plan-ahead-3-words7b-reread-a.md to -c.md) on main at 171ea04e3: word fixes, none about the code's behaviour. Slices a and b, each probed on
the real engine: the gap rule's miss said "no fix inside within 15 seconds", but only the first fix back counts, and only after 2 minutes or
more away. Slice c, probed: "2 minutes after that fix, for one already stopped at it" was wrong after a silence with GPS on (the kept stop
arrives them at the first fix back within 100 m); its F3 to F6 reframed Q-BQ as a choice with the status quo among its options, the user's
words it bears on, and the places that name the cost as they are written; F7 to F9 and the nit, record words. The main session's words on main
(the commit after 171ea04e3), above and in Q-BQ. Not an issue (the main session's): slice a F2, a restart or a stop before the window opens
arrives at the opening, not 2 or 5 minutes after that fix (§3.3 says the 5 minutes count from the later of the first fix inside and the
window's opening, in the same paragraph's section; it needs a stay begun more than 3 hours before the item). This is the last re-read of these
words: their findings shrank to one phrase per slice, each probed; any later word fix goes with the next review of the arrival.

## U195's build and its final review (2026-12-02)

The build (end-anywhere-next, 0a476ca23..f19ed375e, an Opus xhigh builder; hand-back end-anywhere-handback.md, machine-only) and its final
review (a Fable high agent and nine Haiku max slices, about 12:50 to 13:10 PST; end-anywhere-review-*.md, machine-only): every reviewer says
merge after fixes; the code's gate is small and right for what it reads; most findings are the words. Beside it, the real rerun on Gemini (a
Sonnet high agent, end-anywhere-real-brief.md).

### The main session's calls (for fix round 1)

1. **The hold reads moving fast only (U195's own words), not live mode's drive** (the builder's Call 1; a side note, Fable, and five slices).
   `driving(m)` went beyond the pick, "held back only while you are moving fast", with `sameDrive`'s 5 minutes after moving fast ends. Its
   costs, all probed: a car arriving after the end hears the line about 6 minutes after parking (13:16 for 13:10, where the option said "gets it
   on arriving"), in the user's own setup (annai in front while driving) the common late arrival, so the line usually comes once the phone is
   pocketed; a car parking more than about 54 minutes after the end hears nothing (the 5 minutes run past the hour). What the hold buys: a
   stop of 1 to 5 minutes inside the circle mid-drive (a light, a queue beside a place in its hour after its end) gets no line; moving fast's
   own 60 s already holds a short light. The reviewers split (Fable and two slices: keep it, the user's call; two: drop it). The main session's
   call: the user's words, which also make the late car arrival, the common shape, come as they park; the rarer stop beside a place goes into
   the new limitation entry (call 6). `sameDrive` leaves the gate (one part fewer).
2. **The add-on after a swap reads any arrival of the item: Not an issue** (spec-2 F1, docs-main F6, Fable's table): an arrival at the first
   place and a switch, then the second place reached after the end, wakes her to add. C374's approved Why says the end's gate reads any arrival
   of the item (per place would wake her "off plan" after a switch), and C371 accepts an idea minutes after sitting down. Pinned by a test
   (Fable 4, tests F7): one add-on wake after an arrival at the first place, none after a switch before any arrival, on an item with no piece.
3. **A drive's first half minute: Not an issue as behaviour, the words corrected** (spec-1 1, tests F4, docs-main F1, spec-2 F3, words-mixed
   W1): moving fast counts after 30 s of fast speeds, so an end that falls as they pull out of the car park is said (with her add-on if the
   arrival was made), as on main for an arrived item; the line says what is next and when to leave, as they leave. The builder's Call 2 ("not
   said") is wrong; a test pins both shapes (rolling for under 30 s at the end: the line; moving fast for 30 s before the end: none). Reading the
   fix's own speed in the gate (spec-1 1's proposal) is a part for a line that helps them there: not taken.
4. **A place with only a name, an all-day item and a spot get no end line: the words** (skills-1 F-A, spec-3 F1): the code is right (no ended
   watch without lat and lng); on-the-day, plan-a-trip, prepare-a-day, the README and the specs say "a stop with lat and lng and an end (not a
   spot, an all-day item, a flight, train, ferry, bus or coach)"; the new entry says "a place with no lat and lng" for "no place".
5. **The skill words wait for the rerun's counts**: the meal bullet (skills-1 F-B, F-C, F-D; skills-2 F2; Fable 5: the window "between now and
   when they are due" restored unless the rerun shows the new words better, the stop's own meal counting as planned, on the way first, near the
   stop when none is on the way: the user's "what's along the way"); the default personality's add-on (skills-2 F3: "for an idea" back if the
   default adds less than before); history's lines against her results (Fable 5).
6. **The new limitation entry, what is left of Q-BK 2 under U195**, for chief (Q-BR): GPS off or a typed place; a place with no lat and lng;
   held while moving fast, so a stop of more than about a minute or a crawl under 18 km/h inside the circle in the hour after the end gets the
   line mid-drive (words-mixed W3, spec-2 F3, spec-1 2), and so does a drive past within about 30 s of opening annai (Fable 1); in their own
   flow, the line can wait 20 s to 2 minutes after opening for a reading that says they stopped, longer on coarse fixes (Fable 2); an item they
   skipped is heard from within its circle in its hour (the museum next door, their own hotel at night: the builder's Call 5, tests F5, Fable
   6); her add-on only after an arrival annai saw. With the widened texts of C366, C371 and C374 (the builder's proposals, with calls 1 and 2).
7. **The goal note for the user's card (Q-BS)** (Fable): in their own flow (pocketed before annai made the arrival, opened after the end)
   Shiori's idea never comes, so "when there is some time to burn" isn't served there; as picked ("Shiori's added idea still needs an arrival
   annai saw").
8. **Words, Fix now** (every slice; the list in the fix brief): the part 2 spec states the gate once (§2.1) and the other places point there
   (spec-2's simpler route: ten copies had drifted); the answered questions' "pending" markers become their answers (spec-1 6; docs-main F4's
   restored Q-BM marker is Not an issue, chief answered it as C371); "ride" becomes the carriers' list; line references refreshed or dropped;
   the part 3 spec's old gate (Fable 3); the main spec's add-on omits "or nothing more planned today" (W5); the tests' titles and the null-speed
   variant that doesn't test what it says (tests F1 to F3); the 0 of 6 figure cited (spec-3 F7); "that time has passed" (spec-3 F8); main's
   README and main-spec line merged in (Fable's merge note).

9. **The code slice (in last):** its 1 (annai opened while the car already moves within 300 m after the end: the line at the first fix, the
   activity unknown for about 30 s; a trial reads the fix's own speed) is Fable 1's shape: into the entry (call 6), not fixed: the line is
   welcome when they are leaving the place, a drive past a place they never went to within half a minute of opening is rare, and holding while
   the activity is unknown would delay the line in their own flow too (a glance at the table under 30 s would get nothing); its 2 is call 2;
   its 3 (test 63's positive cases run with no arrival, so on main they fail on the arrival gate, not the drive's) Fix now, test; its 4 (the
   comment's "as they sit down") words; its 5b (a walker crossing the circle after the end hears it at its edge) into the entry; its 6 is call 1.

Koe · Realtime's 8 s in the add-on (skills-2 F5) and the named model's first words are the rerun's looks, not this round. The builder's rule
slips (Call 7: two comment edits and one e2e edit by a script through a heredoc; a grep on scripts/stamp.mjs by name): recorded, nothing to undo
(the edits are reviewed like any other).

### The re-review of fix round 1 (2026-12-02)

An Opus xhigh agent and twelve Haiku max slices, from 13:44 PST (brief end-anywhere-rereview1-brief.md, reports
end-anywhere-rereview1-*.md, machine-only; the last in at 14:01). Every one: merge after fixes, all of them words (tests-a: merge as is);
no code or test finding. The calls landed: the gate
holds on moving fast alone, each changed test fails on f19ed375e where its title says (Opus, tests-a), the merge kept both sides, nothing the
part 2 spec held was lost in the move to §2.1 (Opus word by word, and each spec slice). The step back: the findings land where the final
review's did, the words about the end's gate, and are all wording, which RULES says never triggers a design check; the one code finding of the
final review, the hold, is fixed and pinned, and none came again. The main session checked the sensor itself (activity.js:118-121, :241-262;
live.js:1624-1631) before these calls.

### The main session's calls (for fix round 2, words)

1. **The hold's shapes, drawn as the code holds them** (Opus R2 with six probes, s2 1-2, s4 2, s7 F1-F2, s9 F1, s10 F1, code 2). Moving fast is
   the sensor's state: it counts after 30 s at 18 km/h or more and ends 60 s after the first reading under 11 km/h; readings between 11 and 18
   km/h change nothing; a reload or a return on screen with a fresh moving-fast record keeps it (live.js:1629, pinned by live-one-path.test.js:74).
   So a car that was moving fast and goes on at 11 to 18 km/h past the place gets nothing until a minute under 11 km/h or parked, and a reload or
   a return on screen mid-drive gets nothing; the line comes mid-drive for a stop of over a minute, a car that never reached 18 km/h for half a
   minute there (town traffic), a crawl under 11 km/h for a minute, and the first half minute after annai comes on screen or GPS comes on when
   annai last read them stopped or not at all. Behaviour: Not an issue (the user's "held back only while you are moving fast", read by the one
   sensor annai has; each shape that holds goes the way their example goes). Words: every place says it so: the part 2 spec's §2.1 (:159-166),
   Call 30 (:1062-1066), the §7 draft (:658-669) and :912, the main spec (:982, :994); Q-BR and call 6 above are the main session's, corrected
   at once.
2. **"Said as they leave" in the §7 draft becomes "in the first half minute of pulling out"** (Opus R3), as Q-BR already says.
3. **"dated back to when they slowed" goes** (Opus R4, s4 3, s6 1, s8 5, s9 F4; checked: the date is the minute's end, activity.js:260): the
   gate reads no date.
4. **README:59 says the gate in short, with the hour** (s6 2, code 1): the line grew to 2,645 characters, a second full copy of §2.1, and its
   arrival clause lost the hour (lunch to 13:00, parking at 14:10: nothing). One sentence: a stop with lat and lng and an end, within 300 m in the
   hour after its end, not while annai reads them moving fast; the add-on after an arrival annai saw; the shapes go to the new entry, whose
   README clause the main session writes with it. §5.1's "the README says it in short" then holds.
5. **The part 3 spec's test list** (Opus R1): :886-887 "none after a swap made before any arrival" is false since U195 (alternatives 28 asserts
   the line at 13:09 in both cases): the line in both cases, a minute after parking; her add-on only after the first place's arrival.
6. **The open questions marked** (s3 1-2): Q-BS where the specs state the add-on's arrival ("(Q-BS on the user's card; as picked, U195)"), and
   the part 2 spec's header names Q-BR and Q-BS as open.
7. **The leave-lead exception** (s3 3, s10's note): "every end is annai's own line" (In short, §2.1) points to §2.2's no line 15 minutes or
   less before a fixed next item's own reminder (plan-watches.js:560).
8. **Timings with their sources** (s2 3, s3 5, s4 4, s10 F2): "about a minute after parking" with the GPS's own speed, about 100 s without
   (s2's probe); "20 s to 2 minutes after opening" named as the final review's probe (end-anywhere-review-fable.md), with its coarse-fix figure
   (a 13:04 opening with only 100 to 300 m fixes: 13:14:30); Call 30's "at once when they open annai there later" becomes the test's seconds
   (live-moments 9); "when to leave" only where a trip is counted.
9. **What the tests pin, said exactly** (s4 6, s9 F2, s8 1-3): §2.1's "the unit tests pin each shape" names the shapes with a test (the reload:
   live-one-path.test.js:74); the unit bullet at :785-789 (its "not while" list reads as the opposite, "(1 min, an hour)", "no trip counted").
10. **Lost text back** (s7 F3, F5): the draft's Why, "A fix inside on a drive is passing, not being there"; Q-BK's link to Q-BJ 1 and "the
    README's Itinerary section".
11. **Small words:** s4 5 ("a position they typed in"); s5 2 to 4 ("makes watches from plan items only", §2.2's free-time sentence, §2.4's
    "late" from two minutes past the end); s6 3 ("asks nothing"); s7 F4 ("after a gap of two minutes or more"), F6 (C372's words as the entries
    have them), F7 (the jam entry's pair is a crawl and a parked car); s9 F3 (Call 27: Q-BO answered as C372, Q-BO 2 as U196), F5 (Call 15:
    Quiet's exception, "unless what is next isn't on"); s3 4 (the main spec's :994 points to §2.1), 6 (the header's tree); code 3
    (plan-watches.js:466's comment); s4 and s8 6 ("ride" in plan-watches.js's comments :59, :113, :170, :220 becomes the carriers); s10 F3 (the
    car in the first half minute in one place); s5 1 and s8 4 (line references refreshed at the head or dropped).
12. **Not an issue:** s10 F5 (annai's line in the first half minute of pulling out and the driving companion's setting-off wake both name the
    next stop within about 30 s): her wake has annai's line in the conversation (an annai-shown reminder is known to her, transcript.js:402-403,
    by reading), two lines from two sources, nothing wrong said. tests-a's note b and code's call (the hour): C366, approved. s4 1's option (b),
    reading the fix's own speed: declined again (calls 3 and 9).
13. **For Q-BR** (s10 F4, s4 1, s3's call): the mid-drive shapes of 1 touch the example in the option the user picked, "driving past within 300 m
    gets nothing", and a car at 13:10 hears it about 13:11, where the option said "gets it on arriving". Q-BR now quotes both, so chief can judge
    whether it is theirs or the user's.

14. **Test titles** (tests-b F1 to F4, sent to the fixer at 14:01): live-moments 12's "moving fast for 30 s" is of fast speeds; live-plan-watches'
    shapes title names a place with no lat and lng; live-moments 11's "(a known limitation …)" says "the accepted shape" until chief answers Q-BR;
    the `queue` name. No assertion changes. tests-b's N2 (the SAME_DRIVE_MS value pin left with the gate; the constant still drives the activity
    watch and voice, tested there): Not an issue.

The skill words (round 1's call 5) still wait for the rerun's counts; not this round.

### The U195 rerun's calls (2026-12-02)

The real rerun (a Sonnet high agent, 12:55 to about 14:10 PST; end-anywhere-real-report.md, machine-only) ran on the build's head (f19ed375e,
before fix round 1) and main. The named model answered none of 14 requests (503 11, 429 3), so every count is on the labelled substitute (Koe ·
Realtime's Koe on gemini-3.8-live); the named model's cells (history, where to eat with the two added shapes, the add-on, part 3's swap and
hours) wait for its quota after 00:00 PST, never added to these. The control on main reproduced history (0 of 6) but not part B's where to eat
(0 of 6 against 1 of 6) or Quiet adding an idea (2 of 6 against 6 of 6), so those two show no change.

15. **Where to eat on the drive: 0 of 36 set-off runs on both trees** (the skill read in 35): the counts don't decide the meal bullet's words, so
    round 0's reviews do (skills-1 F-B to F-D: the window back, the stop's own meal counted as planned, on the way first; skills-2 item 2: the
    line before it, "only the thing on the way", must not drop the meal, a cause the runs fit). Sent to fix round 2 at 14:07. Still failing on
    the substitute: the named model's run decides whether it needs more than words (the set-off wake's text names only the next stop).
16. **The add-on's sentence in on-the-day stays as built:** the default personality added an idea 6 of 6 (none repeated annai's line alone).
17. **History at a sight works on the substitute:** main 0 of 6, the branch 4 of 6, 3 of them supported by her own results, 1 mis-stated (a
    name the results gave the park, said of the sight), none invented. No change.
18. **Quiet still speaks at the add-on** (24 of 24 add-on runs; on the branch it repeated annai's line 5 of 6, main 3 of 6); the control did
    not reproduce part B, so no change shown; the named model's run decides.
19. **The car arrival at 13:16 in cell 1 is the build's `sameDrive`,** which fix round 1 removed (live-moments 10 pins 13:11); the user's own
    flow got the line at 13:04:05 with no wake, a drive past nothing, an arrival opened after a lock at the first fix.
20. **Koe · Realtime in the add-on:** the idea reached the traveller 6 of 6 with no 8 s error, but the wake's own session closed quiet after
    about 9 s in 5 of 6, and the idea came through the second session Kokoro's note opened, 15 to 76 s after the end. Not a wrong result; a
    look for the next version (what the first session's audio held is not in the records).
21. **The substitute's first words:** median 2.7 s, at most 14.2 s, none over annai's 30 s; the named model's "no output started in time"
    stays unmeasured.

### The re-read of fix round 2 (2026-12-02)

An Opus xhigh agent and nine Haiku max slices, 14:19 to about 14:38 PST (brief end-anywhere-reread2-brief.md; reports
end-anywhere-reread2-*.md, the Haiku ones saved from their hand-backs): each "merge after these fixes" (s1 "as is"); no code or test assertion
wrong. The whole e2e on da45ff31a: 2335 passed / 26 skipped / 1 failed (webkit timeline.spec.js:1085, the web-font fit, untouched, flaky
before; 5 of 5 alone). Step back: every round's findings land in the end's hold. All but two are words (wording never triggers it): the
sensor's rule was copied into five places and each copy drifted from activity.js. The two behaviour findings are calls 29 and 32.

### The main session's calls (for fix round 3, words)

22. **The sensor's rule is stated once,** in the part 2 spec's §2.1, from activity.js with its lines and tests, each sentence verified by a
    probe: the start (a reading at 18 km/h or more 30 s or more after the first such reading that follows the last reading under 11 km/h;
    readings between count on; a reading under 11 km/h restarts it: s4 F5, s8 F1, s3 F3), the end (at a reading under 11 km/h 60 s or more
    after the first one that follows the last reading at 18 km/h or more; readings between change nothing; one at 18 km/h or more cancels it;
    the change dated, the gate reading no date: s2 F1, s4 F6, s7 F1, s8 F1), silence (a fresh record, under 5 minutes old, held on screen up to
    330 s with no reading and a reading between restarting that bound; an older record; a quiet GPS reading still after 2 minutes at a slow last
    speed: s7 F2, s2 F2, s6 2 and 4, s8 F2, s3 F3), and readings only from fixes of 100 m or better (Opus F2). Every other place (the header,
    In short, §1, the §2.3 table, the §5.6 row, the §7 draft, the real-drive bullets at the end, the main spec's two bullets, the part 3 spec,
    the README) carries only the traveller's sentence, word for word, and points to §2.1; Q-BR carries the same sentence. The traveller's
    sentence: "While annai counts them as moving fast, the line waits: a drive past at speed gets nothing once annai has counted the drive (half a minute at 18 km/h or more), and a red light or a slowdown of under a minute doesn't end that count; but in a drive's first half minute (pulling out, or annai or GPS coming on when annai last read them not moving fast or had no reading), in slow traffic, or at a stop of more than about a minute, inside the place's 300 m circle in the hour after its end, the line can come mid-drive."
23. **The quiet rule** (Opus F1, s3 F1; call 7's own words were wrong): none 15 minutes or less before a fixed next item's time to leave (its
    start, with no place), as §2.2 says it, in In short and §2.1.
24. **Timings:** about 5½ minutes (13:09:30, the sensor's 330 s bound) on fixes over 100 m, not "about 10 minutes on 100 to 300 m", which
    was the build's `sameDrive` (Opus F2; call 8's own words were wrong); a car without the GPS's own speed about 100 to 125 s after parking
    (s6 3, s8, Opus's probe), "about two minutes" in the traveller's words.
25. **"A position typed in" is false** (s4 F8, checked at drive.js:165-171 and live.js:461-463): a manual fix is a place picked from the trip's
    places on Driving's "Where are you?", shown when GPS is denied or unavailable. Round 1's call 11 rested on a premise nobody checked. Fixed
    in the spec, the draft, the README (":59, not a place you typed") and Q-BR.
26. **The Why's pair:** "GPS speed under 11 km/h reads a crawl and a walk alike" (s4 F1, s6 1, s7 F3, s8 F4); the hold's end counting every
    slow reading alike (Opus) belongs to §2.1's rule. "The one reading of driving the user named" (s4 F2); the gate reads neither other hold,
    and the sensor uses the 5 minutes only for a restored record's age (s4 F3).
27. **Test citations:** live-geo.test.js:153 for a car going on at 11 to 18 km/h after a drive, :101 for the start's count, :206 for a fast
    reading restarting the minute, :59 for a light (Opus F3, s4 F7, s2).
28. **Q-BS marks:** each sentence that says her add-on needs an arrival says "as U195 picked it; Q-BS, open, asks whether to change it", or
    points to the one place that does (s5 F3, s2 F4, s4 N1, Opus F5, s3 F2). "An arrival annai saw" stays the user's term, defined once in
    §2.1 as any of the arrival's three ways before the item's end, the one on coming back on screen included (s3 F2).
29. **The meal line** (Opus F6, s8 F7; behaviour through the skill): "no meal is planned from now until then (the stop included)" calls for a
    place to eat right after a planned lunch, and when lunch is planned after the next stop. Fix: no suggestion when today's plan has that
    meal at all (eaten already, at the next stop or later); its pin fails on today's words; §5.5's quote and the rerun bullet follow (s7 F6).
    Size: 3798.7 of 3799 KiB, so the line stays about as long.
30. **Refs and small words:** s5 F1 and s3 F6 (stale line references in §2.2 and §3.2, listed there); s5 F2 ("Choosing one event drops");
    s5 F4 (§2.3's driving companion row); s5 F5 ("or already within its circle"); s3 F5 (In short a pointer); s3 F7 ("as a piece is"); s4 F4
    (the 30 s count before an end: 18 km/h or more for the count, so moving fast when it falls; call 3's words were loose); s9 F1 ("fixed
    carriers", plan-watches.js:399); s8 F6 (plan-watches.js:58-59: only running late stops at departure); s9 F2 (the assertion messages at
    live-moments.test.js:328 and live-plan-watches.test.js:1501 say "the accepted shape (U195)", as the titles); s2 F3 (walking counts as not
    moving fast); s1 1 (the README says what moving fast is); s1 3 and s7 F5 (no GPS fix in the last 10 minutes: it waits for the next).
31. **Wrong or Not an issue:** s8 F3 and F5 and s1's note 4 read the branch's older progress.md (main's Q-BR has the clauses and quotes both
    examples); s1's and s7's "a place typed" checks (call 25). s4's call and s2 F1's (b), 11 to 18 km/h restarting the counts: Not an issue,
    kept as built (the sensor is Driving's and voice's too; the traveller's sentence says slow traffic can get the line).
32. **s3 F4, a drive's first half minute** (a car pulling out within about 600 m of a place whose end passed reaches its circle before annai
    counts the drive, and hears the line passing; probed): a shape in Q-BR's entry, with option (b) for chief (also hold while the latest
    fix's own GPS speed is 18 km/h or more); the main session recommends (a). The step back: rounds 0 and 2 both found behaviour in the hold
    (the 5-minute hold, removed; this lag), so no code fix round starts on it; if chief picks (b), a fresh design check of the hold comes first.
33. **Q-BR rewritten compactly** by the main session (2026-12-02, 14:41 PST): the traveller's sentence, the exact rule pointed to §2.1,
    the draft's longer Revisit when, a place picked on Driving, no fix in 10 minutes, the timings of call 24, and option (b).

### Fix round 3 (words and the meal line), done (2026-12-02)

A fresh Opus xhigh fixer, 14:42 to about 15:10 PST (brief end-anywhere-fix3-brief.md, hand-back end-anywhere-fix3-handback.md): 480c4277a (the
specs and README), 9fc1f84e5 (the meal line, its pin failing on da45ff31a's words, the stamp), 71f775cb3 (two comments, two assertion
messages); unit 7212/7212, size 3798.7 of 3799 KiB. Every part of §2.1's rule probed on the real activity.js and the live engine; P6 confirms
call 32's drive past in the first half minute (the line 25 s in, from 600 m). Where the calls were short of the code, §2.1 says it: live
mode's recheck finishes a change without a new reading; a reload's older record reads as none at the gate; no test pins a reading between
restarting the 330 s bound (probes only; wrong, the re-read of 2026-12-05 found live-one-path.test.js:889 pins it); the quiet rule's "time to be there" with no place. Q-BR's "when GPS is denied" corrected on main to
"denied or unavailable". Its Calls to confirm, the main session's reading (to be re-read): the "§5.6 row" read as §6's; 13 copies where some
cells could be pointers alone (left: a copy word for word is checkable); the draft's Why now Q-BR's; the README without a Q-BS mark (it carries
no question ids); on-the-day SKILL.md:19's loose meal condition at an end with free time (not in call 29: for the re-read and the named model's
cells); the live-plan-watches title at :1494 (a title). Next: its re-read, the merge, the gates and the push request, after chief's hold.

### The re-read of fix round 3 (2026-12-05)

On account d after chief's hold (C404, 2026-12-02 14:57 to 2026-12-05 15:10 PST). An Opus xhigh agent and nine Haiku max slices, 15:07 to
about 15:35 PST (brief .superpowers/briefs/end-anywhere-reread3-brief.md, reports end-anywhere-reread3-*.md): Opus merge after fixes (words, and
one skill line); s1 not ready (the sentence's "a red light doesn't end it" against stop, crawl, stop); the other eight merge after fixes. No code
or assertion finding. What they found, verified by the main session against activity.js, live.js and the specs:
- The traveller's sentence (call 22) says "in slow traffic ... the line can come mid-drive", but after a counted drive 11 to 18 km/h keeps the
  count however long (activity.js:118-122, :233: a reading between returns before any hold starts or ends); the line comes in slow traffic only
  when it never counted (a drive that never reaches 18 km/h for half a minute) or when readings under 11 km/h a minute apart end it (stop,
  crawl, stop). Six slices (s1 F2, s2 F1, s3 F1, s6 F1, s7 F1, s8 F1). And annai starting again with a record over 5 minutes old reads none
  at the gate until the first reading at 18 km/h or more (live.js:1622-1626, :1043-1046), so a reload at a light inside the circle gets the
  line (s1 F4, s2 F1, s3 F3): the sentence's "had no reading" doesn't say it.
- §2.1's rule, sentence by sentence: moving fast comes back at once past a bound's end (activity.js:127-130; Opus F1, tests
  live-drive-record :463, :602, :871, :902 and live-one-path :775); a reading between restarting the 330 s bound is pinned
  (live-one-path.test.js:889; Opus F2; the hand-back and this file said probes only); off screen only does a gap clear the kept fixes (s4 F1;
  activity.js:225 against :96-97, :301-302; live-geo.test.js:218); an older or stale record's moving fast has no bound, the 15 minutes
  included (s4 F2; :151-152, :172); WALK_BELOW is 3 m/s, 10.8 km/h (s4 F3); a reading between restarts the bound and never decides a gap
  (s4 F4); the minute counts from the first slow reading (s4 F5); two cites (s4 F6); the live switch, not the phone's GPS, forgets it all
  (s4 F7; live.js:418-429); "fresh" is under 5 minutes and not stale (s4 F8); the inside test is two conditions (s4 F9); the own-flow
  numbers hold for a page kept in memory, while a reloaded page reads none and gives the line at the first fix inside (s7 F3, probed through
  the live engine); 13:04:05 is probed, not pinned (s8 F5); the coarse-fix bound needs fixes of 100 to 300 m (s8 F6).
- The §7 drafts: the Q-BK 2 draft's Why (and Q-BR's on main) lost "by the clock it can't tell whether they are still there or long gone" and
  "telling a light or a queue from being there needs state annai doesn't have" and the jam entry's pointer (s5 O1, s6 F2, s7 F4, s8 F2, s3
  call 3); it lost "one who came after the end, or pocketed the phone before annai made the arrival, hears annai's line alone" (s7 F5); the
  C366 draft rewrites the approved entry beyond its two gains ("how far and when to leave" dropped, "may add" become "adds"; s7 F2).
- Small words: §2.2's quiet bullet and §6's quiet row lack the time to be there for a next item with no place (s5 F1); "the same mark" at
  §2.4 and §3.3 has no referent (s5 F2); §3.2's stay row says "counting the trip" with no trip counted (s5 F3, on main before); :516 for the
  end's own find, which is :541 (s5 F4); `leaving`'s count at :411-412, not :410 (s5 O3); §6's row says the sensor's numbers carry their
  reasons in activity.js, and STILL_BELOW, FAST_FROM and SETTLE_MS have none (s6 F3); §3.4 for §3.5 (s6 F4); the part 2 spec's header still
  says "Q-BR, for chief" (s3 F6); §1's "driving past the diner at speed at 13:20, nothing" holds only once counted (s3 F4); the main spec's
  bullet lacks "about two minutes without the GPS's own speed" (s2 F2); the Q-BK 2 heading names no picked place (s7 F7); the rerun bullet's
  meal condition lost its parentheses (Opus F4).
- The meal lines: the driving companion's parenthetical reads as the cases outside the plan (s9 F3, s8 F4); skills/on-the-day/SKILL.md:19
  ("A meal time falls in it and no meal is planned: where to eat.") has the condition call 29 fixed in the driving line: a free stretch with
  lunch time in it and lunch planned after it asks where to eat (Opus F3, s3 F9, s5 O4, s6 F6, s7 F6, s8 F3, s9 F4; no pin).
- Tests: the two assertion messages say "(the accepted shape, U195)" while Q-BR (U244) is open (s9 F1, s3 F8); the title at
  live-plan-watches.test.js:1494 ("sees", and a drive past "gets nothing" with no "once counted"), :1251 ("typed"), a comment at
  live-moments.test.js:252 and a message at live-alternatives.test.js:607 ("sees") (s3 F8, s7 F7, s8 F8).

Not an issue (the main session's calls): a planned meal they skipped gets no suggestion (s9 F2: the plan stands for the meal, and she reads
the conversation, so a skipped lunch they mention is theirs to say; the eaten case call 29 fixed is the common one); a stop whose last reading
was 11 to 18 km/h, then silence, holds moving fast up to 15 minutes (s2 F3: no fix, no line either way; the line comes a minute after the
first slow fix back, the stated shape); README:59's link to docs/limitations.md (s1 F3: the file holds the end's entries C366, C371, C374);
"(half a minute at 18 km/h or more)" with readings between inside it (s3 F2: a summary; §2.1 is exact); "as a piece is" (s3 F5: an
ellipsis, "as a piece is left unmade"); In short's meal summary (s3 F7: a summary); Q-BR's "when GPS is denied" (s6 F5: fixed on main before
the re-read); one threshold for the sensor, a minute under 18 km/h (s3 F1 (a), s1 F1 (a): the sensor is shared with Driving and voice, and
the hold's behaviour goes to the user through Q-BR, not another code round on the part: RULES' step back); the gate reading the tracker's
count for an older record (s3 F3: the same; named in the sentence as a shape for Q-BR); a drive past on dead GPS after the 330 s bound with a
coarse fix inside (Opus, Not an issue: the approved entry "GPS that dies on the road reads as a stop"; §2.1's shapes name it in one clause).

Step back: every finding is words again, in the same part (the end's hold), and the drift has one cause: the sentence copied into 13 places.
Wording doesn't trigger a design check, but the copies are a part that can go: call 34 keeps the full sentence in five places and points to
§2.1 from the rest. The meal condition drew findings in two rounds; its fix is the one condition call 29 chose, carried to the second skill.

### The main session's calls (for fix round 4, words and the on-the-day meal line)

34. **The traveller's sentence, corrected, in fewer places.** Word for word: "While annai counts them as moving fast, the line waits: a drive
    past at speed gets nothing once annai has counted the drive (half a minute at 18 km/h or more), and a red light, a slowdown of under a
    minute, or driving on at 11 to 18 km/h doesn't end that count; but before annai has counted a drive (its first half minute, a drive that
    never reaches 18 km/h for half a minute, or annai or GPS coming on mid-drive when annai last read them not moving fast, had no reading, or
    last read them over 5 minutes before), or at a stop or stop-and-go of more than about a minute, inside the place's 300 m circle in the
    hour after its end, the line can come mid-drive." It stands whole in: §2.1 (its source), the §7 Q-BK 2 draft, the main spec's end-gate
    bullet (about :994), the part 3 spec's end paragraph (about :383), and README:59 in the operator's form (nothing more or less; it says
    what moving fast is: 18 km/h or more, counted after half a minute, kept at 11 to 18 km/h). Every other place (the part 2 spec's header,
    In short, §1, §6's row, the real-drive bullet, Call 30's entry, the main spec's other bullet at about :982, the part 3 spec's table cell
    and draft 1) carries only: "the line waits while annai counts them as moving fast (when it can still come mid-drive, and the sensor's
    exact rule: §2.1)" (in the main and part 3 specs, "the part 2 spec's §2.1"). A scripted replace with a count check; no copy in any
    other form.
35. **The Why, restored** (the Q-BK 2 draft; Q-BR on main by the main session): "annai knows they are there only from a GPS fix inside the
    place, and a fix inside on a drive is passing, not being there; by the clock it can't tell whether they are still there or long gone;
    moving fast is the one reading of driving the user named; and telling a light or a queue from being there needs state annai doesn't
    have (the jam entry's cause): the sensor needs half a minute to count a drive and about a minute to end one, so that a red light doesn't
    end it, and GPS speed under 11 km/h reads a crawl and a walk alike." The draft also gets back "one who came after the end, or pocketed
    the phone before annai made the arrival, hears annai's line alone (Q-BS, open)".
36. **§2.1, exact** (each sentence checked against the code, as fix round 3 did): moving fast comes back at once past a bound's end, until a
    reading decides, not across a reload (Opus F1: the start, "then still, until that return", "from scratch, except past a bound's end";
    cite :127-130, live-drive-record.test.js:463, live-one-path.test.js:755 for the reload); the restart is pinned by live-one-path.test.js:889
    (Opus F2); a gap's first fixes read none only after annai was off screen, on screen the way from the last fix before (s4 F1; and Opus's
    optional "or from the last fix before, when none is that near"); an older or stale record's moving fast has no bound, the 15 minutes
    included (s4 F2); 3 m/s (10.8 km/h) once, then "under 11 km/h" as its rounding (s4 F3); a reading between restarts the on-screen bound
    and never decides a gap, "the first reading that isn't between decides" (s4 F4); the minute from the first slow reading (s4 F5); the cites
    of s4 F6; the live switch, under its name in the app, for "GPS turned off" (s4 F7); "a fresh record (under 5 minutes, not stale)" (s4
    F8); the inside test as two conditions (s4 F9); the dead-GPS drive past after the bound named in the accepted shapes (Opus's Not an
    issue); each own-flow number with its page state, kept in memory or reloaded (s7 F3: on a reloaded page the line at the first fix inside,
    whatever its accuracy up to 300 m), "(probed)" where no test pins it (s8 F5), and "100 to 300 m" for the coarse-fix bound (s8 F6).
37. **The other spec words:** §2.2's quiet bullet and §6's quiet row, with no place "its time to be there (its start, or a flight's two hours
    before)" (s5 F1); "the same mark" at §2.4 and §3.3 replaced by "§2.1's arrival (as U195 picked it; Q-BS, open)" (s5 F2); §3.2's stay row
    "counting the trip" only when one is counted (s5 F3); :541 beside :516 (s5 F4); `leaving`'s count at :411-412 (s5 O3); §6's row names
    which of the sensor's numbers carry a reason in activity.js (s6 F3: STILL_BELOW, FAST_FROM and SETTLE_MS don't; look for one in the
    second-drive spec and git history, and if found, write it next to the number as a comment, else say "no reason written" and list it in
    Calls to confirm); §3.5 for §3.4 (s6 F4); every "Q-BR, for chief" becomes "Q-BR (U244, on the user's card), open" and Q-BS "(U245),
    open" (s3 F6); §1's drive past "once annai has counted the drive" (s3 F4); the main spec's "by car about a minute after parking (about two
    minutes without the GPS's own speed)" (s2 F2); the Q-BK 2 heading names a place picked on Driving (s7 F7); the rerun bullet's meal
    condition in parentheses as the skill has it (Opus F4).
38. **The C366 draft** keeps the approved entry's words (docs/limitations.md on main, "At an item's end annai's line and Shiori's add-on come
    only while annai is in front and the traveller is still there") and marks only its two gains, "and not moving fast (§2.1)" and "Shiori's
    add-on only after an arrival annai saw (as U195 picked it; Q-BS, open)"; no "(the Haiku check)" (s7 F2).
39. **The meal lines** (skills): the driving companion's :15 reads "...and that meal is nowhere in today's plan (not eaten already, not at
    that stop or later), also say where to eat: ..." (s9 F3, s8 F4); skills/on-the-day/SKILL.md:19 gets the same condition: "A meal time
    falls in it and that meal is nowhere in today's plan (not eaten already, not at the next stop or later): where to eat." (Opus F3 and six
    slices). Pins: the driving pin follows; a new pin for :19 that fails on 71f775cb3's words and passes on the new; the spec's §5.5 quotes
    (and the on-the-day quote at about :601) and character counts follow; the rerun bullet gains the on-the-day control (a free stretch with
    lunch time in it and lunch planned after it: no "where to eat"). `npm run stamp`; the size stays at most 3799 KiB.
40. **Tests' words, no assertion:** the messages at live-moments.test.js:328 and live-plan-watches.test.js:1501 say "(as U195 picked it;
    Q-BR, open)"; the title at :1494 says "counts" and "a drive past once counted"; :1251's "typed" becomes a place picked on Driving; the
    comment at live-moments.test.js:252 and :325 and the message at live-alternatives.test.js:607 say "counts" (s9 F1, s3 F8, s7 F7, s8 F8).
41. **The fixer's Calls to confirm of round 3:** 1, 4, 8 and 9 agreed; 2 settled by call 34 (fewer copies, the rest pointers); 3 reversed
    by call 35; 5 done on main; 6 reversed by call 39; 7 by call 40.

### Fix round 4 (words and the on-the-day meal line), done (2026-12-05)

A fresh Opus xhigh fixer, 15:36 to about 16:00 PST (brief end-anywhere-fix4-brief.md, hand-back end-anywhere-fix4-handback.md): ccb6e54d1 (the
README and the three specs, calls 34 to 38), 44dc3736e (the two meal lines, their pins, quotes, counts and the rerun's fourth control, the
stamp; call 39), c15802a0a (test words; call 40); the main session's baf7dd4f8 moved the main spec's whole sentence into §11.3's gate
definition and the pointer into §11.4's catch-up (the fixer's Call 1). Unit 7212/7212, size 3798.7 of 3799 KiB. The sentence whole in five
places (§2.1, the Q-BK 2 draft, the main spec, the part 3 spec, README's form), pointers in nine, the old sentence nowhere. No reason found
for STILL_BELOW, FAST_FROM or SETTLE_MS (the m5a plan gives only the values), so §6's row says "no reason written" (RULES #11: for the user, with
the merge's Calls to confirm). The C366 draft is the approved entry word for word with its two gains marked. Next: its re-read.

### The re-read of fix round 4 (2026-12-05), and the main session's words from it

An Opus xhigh agent and nine Haiku max slices, 16:03 to about 16:20 PST (brief end-anywhere-reread4-brief.md, reports
end-anywhere-reread4-*.md): Opus merge after one small fix; the slices merge after fixes (s8 merge as is). No code or assertion finding. Taken by
the main session, on the branch in ad4b68c48 (words) and the commit after it (the meal lines), each checked against the code:
- Call 34's "stop or stop-and-go of more than about a minute" says more than the sensor: a reading at 18 km/h or more inside the minute
  starts it again (activity.js:233-236; s1 F1, s2 F1, s7 F1, probed): now "or at a stop, or stop-and-go that doesn't get back to 18 km/h, of
  more than about a minute" in the five places and Q-BR, and §2.1's shapes say a reading at 18 km/h or more starts the minute again.
- The part 2 spec's header and §2.1 named the main spec's catch-up bullet for the whole sentence after baf7dd4f8 moved it to §11.3's end
  bullet (Opus F1, s3 1, s4 F1). "100 to 300 m" for the coarse-fix bound: a fix of exactly 100 m is a reading (activity.js:90), so "over
  100 m (up to 300 m)" in §2.1, the draft, Call 30 and Q-BR (Opus F2, s7 F2). §2.1: a way left open by the fixes' accuracy keeps the bound
  (s4 F2), 13:04:25 back beside the 15 s (s4 F3), live-geo :388 out of the no-speed cites (s4 F4), the return on screen's live.js:1106-1108
  (s4 F5). §2.2: the quiet window runs from 15 minutes before the time to leave on, that time passed too (s6 F1); running late needs a place
  (s5 F1); "already within its circle" (s5 F2); §6's quiet row the same, its reason cell names the placeless flight (s6 F2); FREE_MIN's row
  cites 71f775cb3 (s6 F3); fix round 4's history marks "read as asking" as a reading (s5 F4, s9 F3); "open" said once in the header (s3 4);
  the main spec's catch-up bullet ends "as it does a piece." (s3 2).
- Tests' words: :1281's comment and its helper (`picked`, a place picked on Driving), and "(as U195 picked it; Q-BR, open)" on the titles at
  live-moments.test.js:276 and :302, live-alternatives.test.js:597, live-plan-watches.test.js:1494 and the e2e plan-moments.spec.js:214
  (s9 F1, F2).
- The meal lines (s8 F-A, and a side note): her now block lists only items still to come (context.js:179-188, `x.at >= now`, five), so a meal
  eaten earlier is in no list she is given; both lines now say "(check /trip/plan/: not eaten already, not at that stop or
  later)" (on-the-day: "the next stop"), the pins fail on the old words, the stamp follows; the named model's rerun has the controls
  (setting off right after a planned lunch; a free stretch with lunch planned after it).
- On main: Q-BR's sentence and bound as above, its entry's name as the draft's heading (a place picked on Driving), and its Why with the
  draft's sentence on her idea (s7 F3, F4).
- New, outside the branch: a Deferred entry, "Before a flight with no place, an item's end goes quiet 15 minutes before its time to be there,
  though its leave reminder came 30 minutes before" (s5 F3, s6 F2: two copies of one timing, on main since part 2; folded into the quiet rule's open row by the next re-read); and an open row, the
  approved entry "GPS that dies on the road reads as a stop" says 5.5 minutes with annai open where the sensor holds 15 on screen throughout
  (s2 F3, s4 O1, probed by both): a look first.

Not an issue (the main session's calls): "a drive that never reaches 18 km/h for half a minute" with readings between (s2 F2: a summary;
§2.1 is exact); moving the round history out of the spec (s6 F4: the specs carry their history lines); U245 only beside Q-BR (s7 F5, the
fixer's Call 7); a planned lunch they skipped (s8 F-B: as ruled at round 3); breakfast in on-the-day's "a meal time" (s8 F-C: a meal time
with no breakfast planned is worth a word; the driving line names lunch and dinner by its own older words). The fixer's Calls to confirm: 1
done by baf7dd4f8; 2, 4 (Q-BR now has the draft's sentence), 5, 6 and 7 agreed; 3 (no reason written for STILL_BELOW, FAST_FROM, SETTLE_MS,
nor SPAN_MS, RECENT_MS and the 50 m for the GPS's own speed): for the merge's Calls to confirm, the user's under RULES #11.

Step back: words again in the end's hold, two of them from the main session's own call 34 and swap. No design question; no further words
round on this part unless the user's answer to U244 changes it. Next: the check on the branch, then the named model's rerun (the spec's gate
"before merge") with the meal controls, then the merge, the gates and the push request.

### The re-read of the main session's words (2026-12-05)

An Opus xhigh agent and three Haiku max slices, 16:31 to about 16:50 PST (brief end-anywhere-reread5-brief.md, reports end-anywhere-reread5-*.md),
on ad4b68c48 and f79183e44 and main's 74cee2e36..5d8c49cdf: each merge after small word fixes; no code or assertion finding. Taken by the
main session in df03e1b69: the main spec's quiet window said as §2.2 says it (Opus F1, s1 F-1); §2.2's garbled "from as long before" (s1 F-3)
and "onward" for "on" (Opus nit); the on-the-day count, 168 after the plan check (s1 F-2); both meal lines check "today's items in /trip/plan/"
(s2 F1: the folder holds every day's items), their pins, quotes and counts, the stamp; the e2e title at plan-moments.spec.js:214 and
live-moments.test.js:276 marked "Q-BR and Q-BS, open" (Opus nit); README:59's quiet "or past it" (Opus, optional); "in no list she is
given" (Opus nit). On main: the Deferred entry on a placeless flight's quiet came out again (Opus F2, s2 F2, s3 F1 and F2 found its words
wrong, and s3 F3 that its Revisit picks a design the user hasn't), folded with s1 F-4 (after a next item with no place has started, an end
opened at the place says nothing, and nothing else does) and s3 F3 into one open row: the end's quiet before the next item's reminder, a
design check first (RULES' step back: rounds 3 to 5 each found the quiet's words or shapes wrong). It is part 2's rule, on main since its
release, not U195's, so U195 merges without it. Not an issue: an unplanned meal eaten and never said (s2 N3: the plan has no eaten state, and
she reads the talk); list and read switched off by the user (s2 N2: rare, and the line then says nothing more than before).

### The user's answers U244 and U245 (2026-12-05), and U245's build

The user's picks in chief's dialog, Sat 2026-12-05 about 20:00 PST, relayed by chief (both the recommended option):
- U244 (Q-BR): "Known limitation (Recommended)", option (a): as built; one new entry and three approved entries widened; revisit when a real
  drive shows a line mid-drive or late.
- U245 (Q-BS): "Idea with no arrival seen (Recommended)", option (a): it changes part of their pick; the idea also comes when annai is opened at
  the place after the item's end, not moving fast, with 45 minutes or more free; cost: someone who arrives late and sits down gets an idea for
  time they do not have; a wake costs little on a warm cache and far more on a cold one.

What the main session did with them:
- U244's entry and the three widenings written on the branch (925384754), in U245's form, so the one review after U245's build reads them and
  the merge brings them: "At an item's end: no line with GPS off, a place picked on Driving or a place with no point; held only while moving
  fast" (Q-BR's text without "Shiori's idea only after an arrival annai saw", which U245 takes back); C366 gains "and not moving fast"; C371
  gains annai's line with no arrival and U245's cost in its own words; C374's end-line words say U195 and U245, its Why "The end reads no
  arrival", the per-item arrival kept for off plan. U193's entry gains nothing (Q-BS's (b) clause was for the other answer).
- U245's change: a fresh Opus xhigh agent (brief end-anywhere-u245-brief.md, from about 20:30 PST): `CHECK.ended` passes `endWords`' `spare`
  through; the pins that asserted no add-on without an arrival assert it; the words and the Q-BR and Q-BS marks to the answers. Then one review
  (an Opus xhigh agent and Haiku max slices) of it with df03e1b69's last words and the entries, then the merge.

Calls to confirm (the main session's):
1. The idea now comes wherever annai's line comes, also mid-drive at a stop of more than about a minute inside a skipped item's circle in its
   hour; the option's text named "annai opened at the place after the item's end". It follows from both picks together (the add-on's other
   conditions are unchanged), and U244's entry says it.
2. C366's "(as built; the user's answer to Q-BN may change her add-on)" became "(the user's U192)": Q-BN was answered on 2026-12-01.
3. The Deferred rows "Shiori's add-on at an item's end can be taken up late" and the quiet-hours "couldn't be reached" line were still marked
   as waiting for Q-BN (a side note's catch, 405c305f-60, checked): both now due next after U195's merge, not folded into U245's
   one-condition build. U245 makes the first more likely: the add-on now also wakes her in the user's own flow (annai opened at the table, the
   phone pocketed again soon after).

### The review of U245's build (2026-12-05), and the main session's calls (for fix round 7, words)

An Opus xhigh agent and ten Haiku max slices (brief end-anywhere-review6-brief.md, reports end-anywhere-review6-*.md), about 20:54 to 21:10
PST: each merge after fixes (s7 merge as is). The code change is right and the smallest route; no reader assumes the arrival; the tests fail on
925384754 and pass on 8e449a6bd (four slices and Opus probed it; full unit 7213/7213). Same part as earlier rounds: words, and three shapes the
user's options didn't show, which go to chief as Q-BT (in docs/progress.md): a prepared stop in their own flow gets neither its piece nor her
idea (Opus F1); her idea also with a line mid-drive or at a skipped item (s1 Q4, s2 C1, s4 1, s5 F2, s8 F3); an unplanned meal never told
(s10 F5, which reverses my Not an issue of the re-read 5 section: a meal never said never reaches the talk). No step back: words, and the three
questions.

The main session's words on the branch (a65538895): U244's entry names the idea's conditions, the quiet before the next fixed item's reminder,
and the mid-drive reach as the main session's reading (Q-BT 2 asks); C366's approval trail; C371's Why gains U195 and U245; U193's entry says
the free minutes are in her add-on, not annai's line (s5 F3); C374 says "at a place with no piece" with the idea's condition, and the off-plan
gate's sentence as its own (s9 2 and 3, Opus F2).

Calls for fix round 7 (a fresh Opus xhigh fixer, words and pins only):
1. The §7 copies of U244's entry, C366, C371, C374 and U193 made word for word as a65538895 has them.
2. The main spec's §11.3 "arrived" bullet (:979): "and off plan's gate still reads any arrival of the item (an end's line and her add-on need
   none: U245)" (s8 F1).
3. The part 2 spec: six stale line references in §2.1 (s4 2); "Only the 1.5-minute stop has a test of the end's own" (s4 3); the
   first-half-minute shape gets a no-arrival pin (s4 4); "her add-on comes wherever annai's line comes" and its kind at :46 and :252 name its
   other conditions or point to §3.2 (s4 5, s6 F1); :47 "now says it needs none"; §2.2's free minutes "for an item with no piece" (Opus F3);
   the unit list at :897 (the arrival at 12:02; "U245: arrived or not") and a line for the skipped-lunch pin (s6 F2, F3); "with no arrival, its
   own or another item's" (s6 nit); §6's quiet row points to the open row, not "a Deferred entry" (s10 F3); :158-159 credit U245, not U195 (s1);
   Call 32 lists the mid-drive reach (Q-BT 2) and the prepared stop in their flow (Q-BT 1).
4. The part 3 spec: :383-384, the `ended` row and draft 1 "at a place with no piece" (Opus F2, s9 2); :887-888 "whether or not the first place
   had an arrival" (s9 4); :685 says what was done (s9 7).
5. Code comments: plan-watches.js:468-469 and :533 and triggers.js:22-23 say `spare` is the firing's flag and #deliver's gates decide the idea
   (s1 W1).
6. Test words: the e2e title at plan-moments.spec.js:214 (s1 W2); builtin-skills.test.js:123 and live-moments.test.js:253 quote U245's option
   and mark the mid-drive reach as a reading (s2 F1).
7. The wake's head "and the user is still there" becomes "and the user is there" (plan-watches.js:542), with its pins and the §3.2 quote
   (Opus F4, s1 W3, s2 C3): false for a late arrival or a skipped item, which U245 now wakes her for. Model-facing; not measured.
8. The meal line's parenthetical rewritten whole, in both skills, their pins, the spec copies and counts (s5 F1, the third patch to it): read
   literally, "(check today's items in /trip/plan/: not eaten already, not at the next stop or later)" restricts what she reads; the words say
   that today's items count whether eaten already or at the next stop or later.

Not an issue: s9 8 (a traveller on Driving gets no idea): main.js:234 opens the conversation last open at start, so the trip's is open; the
shape where it isn't is "another conversation is open", stated. s1 Q1 (an opened notification in the same catch-up holds the idea) and Q2
("nothing more today" with no time floor): the add-on's gates since Q-BN's design (U192), unchanged by U245, stated in README:59. s9 6 (the
entry's two extra revisit triggers): they were in Q-BR's full text; a revisit trigger asks nothing of the user. s2 F2 (a baseline taken after
the clock's advance): no wake comes while away (probed); an optional pin, not taken.

On main after the merge (the main session): the two add-on Deferred entries' Q-BN words (s10 F2); the U195 row's 2026-12-02 open call, closed
by fix round 1 (s10 F4); the quiet row's sources (s10 F8); the GPS-dies row gets s10 F6's look (probed: on screen throughout, moving fast ends
15 minutes after the last fix; after a return, 330 s), so its next step is the fix to the user's pick or the entry's words.

Slice s3 (tests) came in after the brief: merge as is; its guards checked by mutation. Its items went to the fixer as calls 9 to 12: "or
nothing more today" credited to §3.2 (U192), not U245, in three test titles and C374's sentence; :1480's title and :306's message; an
assert.match on the skipped mid-drive add-on's text. Not an issue for this change: no unit test of Koe's close letting a fleeting add-on go
(pre-existing; the rule is unchanged).

### The re-read of fix round 7 (2026-12-05), and the main session's calls (for fix round 8, words)

An Opus xhigh agent and eight Haiku max slices (brief end-anywhere-reread7-brief.md, reports end-anywhere-reread7-*.md), about 21:37 to 21:55
PST: each merge after fixes, all words; no code fault (Opus: full unit 7213/7213, typecheck, the stamp current; the pins fail on 925384754).
Same part, words: no step back. Wrong: r6 F5 (the skipped stop's add-on is pinned fleeting, live-moments.test.js:381).

The main session's words on the branch (4aa0c7a46): U244's entry names the idea's sources (U245 for no arrival; U192 and the part 2 spec's
§3.2 for the other conditions and the time rule; Q-BT 1 for a stop whose piece was never said; Q-BT 2 for the mid-drive reach) and calls the
quiet before the next reminder's shapes an open finding (Opus call 2, r7 F2, F3); "the next GPS fix" (r7 N2); C371's Why credits U195 for the
line and U245 for the idea (r7 F1); C374 credits the time rule to U192 and §3.2, and says the line comes once per item (r6 F1, r8 F2).
Held: the entry for U192's rule ("at a stop with a piece she adds nothing", r5 F2, r6 F3) is written once Q-BT 1 is answered, since (a) or (c)
changes it. Left as approved: C366's heading "and the traveller is still there" (r3 F2).

Calls for fix round 8 (a fresh Opus xhigh fixer, words and pins only):
1. §7: the copies of U244's entry and C371, C374 re-synced with 4aa0c7a46, word for word; C367's and C368's drafts replaced by their approved
   entries word for word (Approved lines included); the preface without its duplicate (r4, r5 F1, r6 F2, F4).
2. The drafts' section numbered or named where "§7" points at it (r5 F4: the spec's :38, :49, :172, :336, :1207).
3. Q-BT counted right: the header's :50 and Call 32 name Q-BT 1 and 2; Q-BT 3 (an unplanned meal never told) named where the meal lines are
   discussed (r4 F2, r5 F3, Opus F2).
4. The change log's quote of the meal lines, each line's own words (r5 F5); "it saw them arrive," (r5 F6); Quiet's line's order in the history
   sentence (r5 F7); "named none on either tree" made plain (r6).
5. :448 cites `times` (:338-342) for the end wake's span (r4 F1).
6. The arrival at 12:00, not 12:02: the unit list (:918), live-moments.test.js:366 and the helper's JSDoc (:39) (Opus F1).
7. live-plan-watches.test.js:1480's title: "with time to fill (45 min or more, or nothing more today: §3.2, U192), arrived or not (U245)"
   (Opus F3).
8. builtin-skills.test.js:122-126 and live-moments.test.js:3-4 add "or nothing more on the plan today (§3.2, U192)"; :149's quote with "in
   /trip/plan/"; live.js:1760-1761's comment the same (r1 F1, F2; r2 F1, F2).
9. "Still there" in what Shiori reads becomes "there", as the wake's head did: DESCRIBE.ended (plan-watches.js:624) and its pin (:1234); the
   three skills' end lines (on-the-day:16, prepare-a-day:11, plan-a-trip:19), their pins (builtin-skills :127, :136, :137), the comment
   (:134), the spec's quotes (:612) and counts (r1 F3, r3 F1, Opus call 1). The comments that define "still there" as the inside test
   (plan-watches.js:81, :465) say "there". The main spec's :971 event table likewise.
10. The main spec's :982 and the part 3 spec's :383 and :691 mark the idea's mid-drive reach as the main session's reading (Q-BT 2); the part 3
    spec's :691 credits the time rule to U192 and §3.2 and mirrors C374's once per item; :686 names the entry by its title; the main spec's
    §6.6 fleeting line names the hourly limit's drop (no card) and a Live close's let-go (r8 F1, F2, F3, F5).

### The re-read of fix round 8 (2026-12-05), and the main session's last words

Fix round 8 (a fresh Opus xhigh fixer, brief end-anywhere-fix8-brief.md, hand-back end-anywhere-fix8-handback.md; 6855feec9..1f56b80a8):
calls 1 to 10; unit 7213/7213, size 3798.9 of 3799 KiB; plan-moments e2e 31 passed / 1 skipped. Its re-read (an Opus xhigh agent and five
Haiku max slices, brief end-anywhere-reread8-brief.md, reports end-anywhere-reread8-*.md), about 22:15 to 22:30 PST: each merge after small
word fixes, no code fault; Opus: no further fix round needed. Wrong: q5 F3 (C371 quotes chief's relay of the option the user saw, "an idea
for time they do not have"; the question's own text said "free time they don't have"; the relay is what they saw) and q5 F4's "an item with
no piece" (after a swap the item's piece is the place's, so "a place with no piece" is right).

The main session's words from it (3afa6f719): C366's title and What say "there" (q1 4, q2 1); U244's entry credits U195 for the line and
chief's C368 for "online" (Opus F1, q1 3); C374 and the part 3 spec: the line whenever they switched, the hour chief's C366, once per item as
every end, the time rule U192 (q5 F1, F2; q3 F1); "a close that keeps or forgets what waits" (Opus N1); the 36 set-off runs on the substitute
(Opus N2); README:59 "while you are there" (q3 F2); the counts name the bullets (q1 1); the design's term "there" at :280, :714 and :375 (q1 2,
5); builtin-skills.test.js:134's comment (q4 1); docs/progress.md's Q-BT header counts two shapes and a meal-line one (q2 2). Left: loop.js
admit's JSDoc on the hourly limit's card (q3 F3; older than the branch, :1434 says it right; a src comment would cost a stamp and 0.1 KiB of
the size budget is left); the remaining "still there" labels in the part 2 spec (Opus: a label, no sentence false). One Haiku max re-read of
these last words runs beside the merge.

Calls to confirm (for the merge): the one-hour window is chief's decision C366, not the user's words (U195 said "whenever annai is opened at
the place"; q5 A, r1); the U192 entry ("at a stop with a piece she adds nothing") waits for Q-BT 1.

### The design check of the end's quiet (2026-12-05), and the main session's call

A fresh Fable high agent (brief quiet-design-brief.md, report quiet-design-fable.md, probed on the live engine in scratch): the quiet before
the next fixed item's reminder (`endWords`, plan-watches.js:560) is not needed. It was written (e693b659d, "my reading") when an end was a wake
for Shiori; since U192 the end is annai's own line with no model, her add-on needs 45 minutes free so it never falls in the window, and a
traveller who set off on the reminder is gone or moving fast by the end. All the quiet's findings (rounds 3 to 5: s5 F1, F3, s6 F1, F2, s1
F-4, s3 F3, Opus F1, F2) need the line; with it gone none survives, and no silent shape is left. The new pair (annai's end line and the next
item's reminder in one look or up to 15 minutes apart): Not an issue (both true, they agree). Rejected: s1's `&& m.now < next.by` (a ten-minute
delay, a third window), the reminder's own due (couples two watches), known limitations (three entries for a rule whose reason is gone).

The main session's call: drop it (Calls to confirm: one more annai line in that window; it moves the build onto U192's "annai now says its own
short line at every end" and U195's "held back only while you are moving fast"; one line to undo). Built with C475 on piece-idea-next (the
builder's message, about 22:59 PST). Not verified: how Shiori's leave turn reads right after annai's line; a cell in the next real model check.
The limitation words (U244's entry's quiet clause) and the open row go with the merge.

### The review of C475 and the quiet's drop (2026-12-06), and the main session's calls (for its fix round 1)

An Opus xhigh agent and eight Haiku max slices (brief piece-idea-review-brief.md, reports piece-idea-review-*.md), about 23:48 to 00:20 PST:
each merge after fixes; the code right, nothing fires twice; the quiet's drop as the design check put it. One behaviour finding from four
readers (Opus F1, p1 F1, p2 C1, p8 F1): the end held her idea on any arrival of the item, so a place switched in after an arrival elsewhere,
its piece never said there, got no idea; 626d2efed had written that edge into two entries as C475's, which C475 doesn't say. The fix at
source needs no new state: the arrival record already keeps its place (`#spent` compares it), so the idea is held only after a piece given at
that place. The main session took it (fix now), and wrote the entries in that form (78221eadf: the edge gone; C371's and C374's Why; U192's
entry with "time to fill or nothing more planned today", "given on arriving", U245 credited).

Calls for fix round 1 (a fresh Opus xhigh fixer):
1. Code: `CHECK.ended` clears `spare` only when the item has a piece and its arrival fired at this place (the record's place, as `#spent`
   reads it: `!f.place || samePlace(f.place, w.place)`); off plan and running late keep the item-level test. Pins: a place switched in after
   an arrival elsewhere, reached after the end, gets the idea (the switch test's second half flips); a reload after a piece was said keeps no
   idea (p2 F2, unpinned today).
2. Words: the part 2 spec's eight copies re-synced with 78221eadf; §2.3's heading (the end and the next item's reminder can give the same
   time to leave within 15 minutes, which Call 34 accepts; p3, p4 F5, p6 F5, p7 5, p2 C2 listed there); "one who set off on the leave reminder
   is gone or moving fast" becomes the gate's words wherever it stands (spec §2.3 and Call 34, the main spec's §11.3, endWords' comment; p1 F3,
   p2 F4, p4 F1, p5 F1, p7 6, p8 F7); a piece shown on a silent card counts as given for the end (Option A of p6 F3, p4 F4: §4's row and §3.4's
   "unsaid" say so; README:59's "said as you arrived" becomes "gave"); the stale sentences after C475 (§2.1's row, §3.2 :437 and :441, :469-470,
   the part 3 spec's :383 main case, :686, :694; Opus F2, F3, p5 F8, p6 F2, p8 F2, F3, F5); triggers.js:22 (Opus F4); "Why (chief)" (p8 F4);
   the drop credited to the user's words it moves onto (p5 F2); the flight's 30 minutes (p5 F3); refs (p5 F6, p6 F1); "now takes" (p5 F7);
   "nothing new is said" (p6 F6); :1096-1098, :993 (p7 1, 3); "agrees in its words" (p7 7); one name for Q-BK 6's draft (p4 F6b, p7 2); test
   titles live-moments.test.js:113 and :318 (p2 F5, F6).

Not an issue: a begun next named "Next on the plan" in annai's line (p1 F2, p2 F3: true, its time shown, running late speaks too); a piece
written onto an item after its arrival (p2 F1, Opus: she was woken at that arrival); U245's cost quote (p5 F4: chief's relay of what the user
saw); a Say it tap then her idea (p5 F5: both true, the traveller chose to hear the piece early); U192 for the piece rule (p6 F4: Q-BJ 1 (a),
which U192 carried, said "annai says its own short line at a prepared item's end … with no model").

### The rerun on Gemini after U195 (2026-12-05 16:30 to 2026-12-06 about 00:39 PST), and its calls

A Sonnet high agent (brief end-anywhere-real2-brief.md, report end-anywhere-real2-report.md, machine-only), trees from before U245
(f79183e44, main control 977c9e68d). The named model, gemini-3-flash-preview, ran one round (28 runs, after its quota reset; the evening's
quota went to the harness's own failed first versions); the labelled substitute, gemini-3.5-flash-lite, the full set (84 runs). Part 3's cell
(swap clauses, the hours check) not run: the named quota didn't reach it.
- The user's own flow, real engine, no model: back at the table at 13:04, the line at 13:04:05; by car, at 13:11:05; a drive past within 300 m,
  nothing; no wake for the end in any flow.
- Where to eat on the drive (the driving companion's meal line): named model, set off at 16:10 with dinner unplanned, a place card in 2 of 3 on
  the branch against 0 of 4 on main; the controls (right after lunch, lunch planned after the next stop, no meal time) 0 in every run. The
  substitute never names a place to eat (0 of 12), so it can't tell the words apart.
- The add-on's meal line: no lunch anywhere, named 2 of 2 (one card); lunch later or eaten earlier, 0 on the branch (main once suggested lunch
  after it was eaten, 1 of 2: too few to count). She read /trip/plan/ rarely in the add-on (1 in 80 runs), so the check-the-plan words aren't
  what decides it.
- The add-on with an hour free: the default personality added an idea 8 of 8 (named and substitute); Quiet gives the closed overlook's status
  (the skill's exception) or sleeps, adding an idea 1 of 2 on the branch against 2 of 2 on main (named, too few to count).
- History at a sight: substitute 6 of 6, one name mis-stated in a note (not spoken), none invented; named 2 runs, history in both notes, heard
  in 1, once said with no look-up (true).
- The named model's first words in the morning: Kokoro median 4.3 s, p90 6.8 s; Koe median 2.5 s, p90 8.3 s, max 26.8 s; none over 30 s. In the
  evening its first words were often over the 19 s voice-on wait (the harness's own spacing may have added to it).

The main session's calls: no skill words change from these runs (the new meal words did what they were for where the named model ran; the
plan check isn't what moves her, and asking her to read more would be words no run supports). Left for a later named-model day: part 3's cell
(swap clauses, the hours hand-check) and a third run per cell. Three of the harness's kept Google turns were left undeleted (a refused deletion
in one set-aside run; synthetic trip data only).

### The re-read of C475's fix round 1 (2026-12-06), and the main session's calls (for its fix round 2, words and pins)

An Opus xhigh agent and six Haiku max slices (brief piece-idea-reread1-brief.md, reports piece-idea-reread1-*.md), about 00:49 to 01:06 PST:
the code does what call 1 says (a place switched in after an arrival elsewhere gets the idea; a reload keeps it; off plan and late unchanged;
nothing fires twice). Five readers found the rare edges of the stand-in the end now reads, "the item's last arrival, with a piece, was at this
place" for "the piece was given here": a switch away and back past the end (Opus F1, k1 F1, k2 F-A, k3 F3, k5 F2, k6 F1), a place renamed or
moved after its arrival (k4 F3, k6 R1 and R2), a Say it tap (k4 F1, F2), a piece written onto the item after its arrival (k4 F4). The main
session's call: keep the code (a per-place list would mend only the first, and the others need marks of their own); the edges go to chief as
one known limitation (Q-BU, recommended (a)); until the answer the words say "the item's last arrival" and the entries call the edges an open
finding (8238a690e). Same part as the review's F1 (the arrival record): no step back yet (round 1); if a round 2 patched the record again it
would be due.

Calls for fix round 2 (a fresh Opus xhigh fixer, words and pins only):
1. Pins: S4 in live-alternatives.test.js (the diner's piece at 12:00, a reload at 12:30, a switch to Harbour, Harbour reached at 13:08 after
   the end: one idea wake), failing when #recall drops the place (k2 F-B, k1 F2).
2. Words, the stand-in read honestly: "its arrival" becomes "its last arrival" in the spec's code-level sentences (§2.1, §3.2, the place list,
   Call 33; Opus F1, k1 F3); the open edges named once in the part 2 spec with a pointer to Q-BU; the skill's end paragraph left as is (it
   reads true in every common shape; k5 named it); the eight copies re-synced with 8238a690e.
3. Words: README:59 "not at a stop whose piece annai gave there as you arrived" (k3 F1, k6 F3); README:58's switch-back sentence as the code
   does it (k3 F2: a swap back gives the piece again only once they arrived at another place since); the spec's :367 "(Call 34, to confirm)"
   (k3 F5); Call 33's "The code:" sentence with "there (since fix round 1)" (Opus F2); the arrival window's end at :371, not :369 (k4 F7);
   live-plan-watches.test.js:1325's title ("about N min free" until 45 minutes before, then "in N min"; k6 F4) and :1504's (k2 F-C); one
   sentence in §2.1 on what "the same place" is (samePlace: exact point and name; k4 F3).

Not an issue (again): a begun next named in annai's line (k4 F5; ruled at the review: true, its time shown, running late speaks too). Wrong:
none counted beyond k4 F5.

### Q-BU's entry (C485) and its re-read (written 2026-12-06 02:36 PST)

Chief's decision C485 (2026-12-06 02:20 PST, not the user's words): Q-BU option (a). The main session wrote the entry "The end reads the item's
last arrival as its piece given there" and a README clause (d69723688, 794d9f2e0; a side note caught two README edges first). Two Haiku max
re-reads (qbu-reread-haiku-a.md, -b.md; slice a probed the four edges on the live engine): wording only, 18 findings, taken in a178b5d78. The
main session's calls:
- **Not an issue:** a piece taken off the item after it was given there lets her idea come at the end (slice a's F1, probed). The stop then has
  no piece, and a stop with no piece gets her idea by design (the part 2 spec's table, "no piece, her wake"); the entry's first sentence now says
  "at the end of a stop that has a piece", and its Why says the hold reads the item as it is at its end. Not a fifth edge, so C485 stands as approved.
- Offline at a plain arrival (W8, F9): annai says its line then, and she is told of the arrival once the connection is back (live.js:1782-1787);
  both reports right, the entry says both.
- A piece shown with voice off counts as given, as a silent card does (F7: the record is written at the firing, live.js:1714); the U192 entry's
  parenthesis says so.
- Two test pins (slice a's real test): a switch back before the end with an arrival there again (0 ideas), and a piece taken off after its
  arrival (1 idea), beside live-alternatives.test.js:597-:718. Test only; they go with the next src branch's fix round (addon-late-next).
- limitations.md:3 said every entry was approved by the user; it now names chief's decisions and deferred entries.
- Its round-1 re-read (qbu-reread1-haiku.md): two wording faults (a switch back says a piece only after an arrival at the other place; edge (1) also when nothing was said there), taken in 5d8ce48da with an old entry's Approved words; the re-read of those goes with addon-late-next's review, which reads main's docs since 794d9f2e0.

# Part 5, her voice made ahead (clips): the spec check and the main session's calls (2026-12-07)

The spec: docs/superpowers/specs/2026-12-07-plan-ahead-5-clips-design.md (b1b20f4b4, before its revision). Its check (RULES' "Spec check"): a fresh
Opus xhigh agent and a Haiku max beside it (machine-only notes: plan-ahead-5-spec-check-opus.md, -haiku.md). Both: the writer's central finding holds
(Safari names no connection, so on an iPhone `connectionOf` says `unknown` and the pack keeper's by-itself run, which needs `wifi`, never starts:
src/ui/platform.js:79-86, src/core/pack/keeper.js:259; MDN's compatibility data); most code claims check out. The questions it raises are Q-CN in
docs/progress.md, built meanwhile in their recommended forms, marked pending. Everything below is the main session's call, for the spec's revision, each
in its Calls to confirm.

- **The making request gets its own time limit** (both checks; the main session read speech.js:100-120: a whole clip has the voice's wait until its
  headers and again from them to its last byte; the repo's probe in speech-openai/index.js:216-220 shows a whole MP3 ending about half a second per
  second of speech, so a 30 s piece passes the 10 s meant for one sentence): the voice's wait plus the piece's estimated length of speech
  (`estimateSeconds`, stream-start.js), its reason written beside it and checked by the real check (Japanese pieces of about 250 characters included).
  One clip per piece stays (Q2 (a)); the traveller's "Wait for the voice" is unchanged (raising it would lengthen C526's wait).
- **A failure of one piece doesn't block the rest** (Opus 3.2): a link failure, a rate limit or a refused key ends the run; a refusal of that piece
  (another 4xx, its own time limit) skips it until its text or voice changes or annai restarts (kept in memory only), so one piece can't spend a request
  at every look. The voice's own retries inside a request (without the style; MP3 then WAV) are said (Haiku 3.3).
- **Its own run, not inside the keeper's `#auto`** (both: :259 returns on a running download, any connection but `wifi` and a hidden page, :261 on a
  trip with no pack): the reviser picks the fewer parts (a run in the clip module poked by the keeper's existing events, or its own listeners) and says
  why; PackKeeper changes as little as the run needs. The run's end asks for one more look when the plan changed during it (Opus 3.6). Not named
  `keepClips` (Settings → Voice's "Keep voice clips" is the traveller's recordings: Haiku 3.5).
- **The run holds the screen while it runs**: one more job of the keep-awake, through watch-mem-next's `during(job)` (so part 5 builds after that
  branch merges). Making her voice for the day is work she does for them (U281, "As built": held while Shiori works on anything); otherwise a run still
  going after her turn stops at auto-lock (Opus 2.1). Draft 1 narrows to the side button and another app.
- **No Spend per day gate** (Q6 (b), Opus): a clip request replaces the one saying the piece would make, Spending counts it as a voice call, and the
  turns that write pieces already stop at the limit; it saves an option, its wiring and a store-wide read before each clip.
- **Other places' pieces are not kept** (Q4 (b), Opus; Haiku agreed with (a)): up to five per meal and stop, mostly never taken, would double a day's
  requests and storage against the free voice's daily cap; a swapped-in place's piece is said as today. A narrowing of "a clip per piece": put to chief
  (Q-CN 4).
- **No `whole` option** (both): the making call asks as today's path does when not streaming; a voice with its Stream switch on keeps what it sends
  (inside draft 3's range).
- **Say it says the piece, then a stop's notes, from the clip** (Q3 (a), both agree; it changes the main session's own call of part 1); §4's text made
  to match (Opus 2.5). **The panel line stays** (Q8 (a), both).
- **The phone-voice option gets its own row**, waiting on the user's check 4bf (Opus 1.3), so the pick isn't lost when part 5 closes.
- Smaller, for the reviser: step 5's delete and `forget` only when the run wrote a clip or found an unwanted one (Opus 3.4); the archive's seq from the
  unfiltered log (3.5); "today" in the item's zone (3.7); `heard` said plainly for a whole clip (empty for Japanese and Chinese; nothing on these
  paths reads it: 3.8, Haiku 3.7); the lookup's mapping of a missing file and a missing blob (Haiku 3.6); `pieceSaid` trims notes as plan-watches does
  (Haiku 3.8); tests: a reload with the network gone, clips re-made after her patches counted in the real check, the helper is `speechOut` (Opus 3.9);
  the files tool's words on the offline folder (3.10); the Ambient caveat with the phone locked or Maps in front (Haiku 1.7); the citations (Haiku 3.9);
  the "20 requests a minute" claim checked or dropped, and draft 4 naming the 50 a day shared with Shiori's own requests on free models (Haiku 3.10, Opus
  2.2); a fresh install with the phone's voice first makes nothing (one line, Haiku 1.8); the text of every kept piece goes to the voice provider ahead,
  not only when said (one line, Haiku 1.6).

## Part 5's final review (2026-12-07) and the main session's calls (for fix round 1)

A Fable high final review and eleven Haiku max slices (machine-only notes: .superpowers/briefs/pa5-reviews/). Verdict: merge after fixes. Taken, each verified by a probe of a reviewer's or by reading:
- **The clip's key holds everything that changes the sound** (Fable B1, Haiku s-voice 1, both probed): the model's and the voice ability's Extra request fields and the ability's base URL join the key in `firstVoice`; the key's sort moves into `aheadKey` (s-ahead 5), with a golden key pinned (t-ahead T2).
- **A piece refused as too long is the piece's own refusal** ('context' skipped like 'bad-request', d-spec 1); **a change under /llm/ clears the skipped set** (d-spec 2); **a time-out no longer skips a piece for the session** (s-ahead 1, reversing the reviser's rule the main session took: the time limit is an estimate until the real check, and a flaky link would leave a stop's piece unkept until a restart): a timed-out piece is passed over for that run only, two in a row end it.
- **Upcoming pieces before ones already passed today** (s-ahead 2).
- **A switch to the phone's own voice deletes the kept clips** (d-spec 3, as the spec said; deviation 5 reversed: a WAV voice's clips could be hundreds of MB with nothing on screen).
- **A clip write doesn't make a trip read "changed since its backup"** (d-spec 4, s-pack F1, probed): clips are the first files kept out of backups (main backs up the pack's files); the fixer takes the route with fewer parts after reading the workspace: clip writes and deletes that log nothing (then the archive's history filter, the whole-log seq and the clean-up forget go), or the two readers (backupState, changedSince) skipping clip entries.
- **An empty reply is not kept as a clip** (t-voice F2a); **stop() clears a pending look** (t-ahead B3).
- Tests: the keeper's "no run by itself" tests on `cellular` (Fable T1, flaky under load on `unknown`); the offline spot after a reload with a spot never passed before the cut and the clock past a settle, in both engines, and the WebKit no-fire found out (Fable T2, t-e2e F1: likely the test re-passing a spot already spent; if not, a fix at source in the live engine); the two surviving mutations pinned (Fable T3); the open-microphone rule for a kept clip (t-voice F1); the hold sampled while the run makes clips (t-ahead T1); t-e2e F2, F3, F6, and F4 tried.
- Words: README :50 (on Wi-Fi where the phone names it; pieces from today on), the "on an iPhone" parentheticals as the browser's rule (d-readme F1-F3), C526's "when it plays" (d-limits W3), the stopped-download entry's Wi-Fi example (d-limits W2) and its iPhone hour (Fable W6), the spec's failure words (Fable W2, d-spec 5-7), an "As built" note in the part 5 spec (Fable W3), the files tool's refusal (Fable W5, t-rest 3), the strings (zh 11c5pj7 natural, ja 「保存済み」, the panel's count "for the stops from today on"), comments (s-ahead 3-4, t-e2e F5), test titles (t-rest 1-2).
Not taken: the unreadable key store (t-ahead B1: the same words go to the same voice when the reminder path says them today; not new with part 5); a blob lost under a listed file (t-voice F2b: not a state annai's store produces); an HTML reply kept as MP3 (t-voice F2c: the reader's tolerance, today's playback too); the WAV flip and the restore corner (Fable, unsure); C526's undo quote (d-limits W4: chief's words); the iPhone words in approved entries stay in Q-CN 1's recommended form on the branch, which merges only after U298 (d-limits W1, s-pack F3).

## Part 5's re-review of fix round 1 (2026-12-07) and the main session's calls (for fix round 2)

An Opus xhigh re-review and nine Haiku max slices (machine-only notes: .superpowers/briefs/pa5-reviews/rr1-*.md). Verdict: one more small round. Taken:
- **B1, the trace:** a clip's making request is traced where every other voice request already is (the system scope: Voice.scope), not in the trip; so a clip run never makes the trip read "changed since its backup" (probed by three reviewers: the trip trace did), and Spending still counts it. The trip's own Trace no longer lists clip makings: the spec's §2.3 reason for the trip trace was the spec writer's, not the user's.
- **B2:** clips are deleted only when Speech out's first entry is the phone's own voice by the config; a provider voice whose plugin isn't running (held, failed, switched off) leaves them (two reviewers traced it; a reload past the worker would have deleted every clip).
- **B3:** a piece is "passed" only after its own window closes (the plan watches' rule: its end, else 3 hours after its start; one helper shared with plan-watches.js), so a stop the traveller is late for keeps its place.
- **A server error or an empty reply for one piece** is passed over for that run like a time-out (an answer between breaks the row; two in a row end the run), so one piece can't block the rest at every look.
- **L1:** the skipped set clears on a change to roles, models or providers only (halves.js's pattern), not on every /llm/ write.
- Tests: the clip between two time-outs (r1-t-ahead's verified block); one test through the real service and trace after a recorded backup; sayPiece with an unreadable key list; the trip record untouched by a clip write; the Live e2e counting speech after the cut; the WebKit `getCurrentPosition` kick removed if a no-kick run passes (r1-e2e E1), else its real rule written.
- Words: every "never reads changed" claim true after B1; the As-built note (deviations 7 to 10, the phone-first rule after B2, Calls 3, 5, 10 brought up to date); README :50 "once its clip is kept and plays"; the stopped-download entry's iPhone sentence (r1-d-entries F3); the spec's panel line and refusal words; "under half of that limit"; firstVoice's effective address; the Extra fields' words (the config already drops a null); comments (SETTLE_MS, ChromeOS); the phone check adds the cold start (close annai, airplane mode, open it, pass a spot) and, for the existing first-position row, whether positions keep coming after a reload.
Not taken: the ja 「での」 (the re-review reads it as matching the Prepare line); an empty reply traced 'ok' (minor, moot once traced to the system scope); a pre-fix part 5 build on a real phone (none ran: the real check ran in containers); the WebKit module-import messages after a reload (the replaced document's, read from the code; main loads them the same way).
New row: **"voice": null in a voice's Extra request fields never reaches the request** (pre-existing since 2026-10-24, found by the re-review: the config's merge drops the null, so README :74's ByteDance advice can't work through the screens): its own change.

## Part 5's design check of the clip run (2026-12-07) and the main session's calls (for the rebuild)

After the re-review of fix round 2 found four more shapes in the clip run's own rules (RULES' step back), a fresh Fable high agent (machine-only notes: .superpowers/briefs/ahead-design-fable.md, measured on the stand-in) found the root of every round's finding there: the run kept or derived its own answer where another part had one (the watch's window), or carried an answer past the moment it was true (the wanted set, a second voice query, three ways to sort an error). Taken, its shape C, built as one small rebuild of `#run` and `wantedAhead`, not a third patch round:
- the pieces and their windows come from the plan watches' own reading (`planOf`, moved out of live.js and shared), so a stay's arrival piece stays wanted until check-out and sorts as still to come;
- no first voice (held, failed, switched off, or the phone's own first): make none, delete none; `Voice.phoneFirst` and the phone-first delete go (the design check's Call 1, put to chief as Q-CQ below);
- clips are deleted only in the turn that finds nothing missing, from that turn's own reading (no wanted set carried across reads, no clean-up in `finally`);
- two classes of failure: the provider refused this piece (skipped for the session, as now) or anything else (passed over once, two in a row end the run): the 503/500 split goes;
- a failed plan read ends the run with nothing deleted.
Kept: `firstVoice` (whose voice a piece is in, not who can speak now), `#skipped` and its clear, `passed`, `missed`, `#again` (its real reason: a look landing while a job reads nothing), `failed`, clips for passed pieces (Say it on pieces waiting in the list). With the rebuild: the round-2 re-review's words (rr2-opus W1-W3, the slices' wording: the spec's §2.2 key, §5 Trace scope, §6 Spend, Tests list, Calls 5; the stay order; "speech-out requests"; the stopped-download entry's panel words; firstVoice's comments; e2e round numbers), and rr2-haiku-t-ahead's three tests.
Not taken: a browser with no speech engine and the phone's voice listed first gets no clips (and now loses none): Not an issue (no phone lacks an engine; the remedy as on any phone: put the provider's voice first). The 503 split's own question goes with the two-class rule.

## Part 5's review of the rebuild (2026-12-07) and the main session's calls (for its fix round)

An Opus xhigh review and eight Haiku max slices (machine-only notes: .superpowers/briefs/pa5-reviews/rb-*.md): the rebuild reaches the goal and is as simple as the design check said (6,000 random plan comparisons: the new code wants a superset, only pieces whose window is still open; no piece dropped or reordered). Three edges of the one delete turn, all taken as small fixes in `#run` that keep the same-turn reading:
- **A full phone:** when a clip's write is refused for room, delete what that turn's reading doesn't name, then end (otherwise the delete turn never comes while any piece is missing: the Opus review's B1, measured).
- **A passed-over piece:** no delete while a piece passed over this run is still missing (refused pieces don't hold it), so a voice change with one time-out doesn't drop the old voice's clips before the new voice's are all kept (rb-haiku-ahead F2, probed).
- **The voice read again:** just before deleting, read the first voice again and the stop signal; a change or a stop deletes nothing (rb-haiku-spec5-3 B1, rb-haiku-spec5-2 F6).
Tests: each of the three; MISSES with plugin and type-missing (rb-haiku-t-ahead F1); the e2e's "played again" asserted or dropped from its title (rb-haiku-t-rest 1). Words: every slice's list (the As-built note, "until their voice is first again", "once no piece is left to make", the stay "with a place", a plugin's own error counting toward its switch-off, the stale decisions 3 and 7, line references, "outside a simulation", the C159 and C163 Approved lines restated with U298).
Not taken here: a Gemini voice ignoring its Extra request fields (pre-existing; joins the "voice": null row, its own change: the same family, Extra request fields not reaching speech requests); the panel counting a refused piece as not kept (by design: its clip isn't kept).

## Part 5's re-review of the rebuild's fix round (2026-12-07) and the main session's calls (for its words round)

An Opus xhigh re-review and six Haiku max slices (machine-only notes: .superpowers/briefs/pa5-reviews/rf-*.md). The Opus review: merge after the words; the three edges of the delete turn are right and as small as they can be (probed: a full phone with a passed-over piece frees room first; a voice change during the refused write deletes nothing; the lunch test passes on an unnamed connection too, so its `onMobileData` hides nothing); RULES' step back: every round's behaviour findings landed in the clip run's delete and wanted rules, this round adds none, the part is settled: no further fix round on it.
Taken, as one words round (a fresh Opus xhigh agent; no change to src but comments):
- the "pending Q-CN" and "pending Q-CQ" marks become the answers (U298, U299, U300, C561 to C564, C566) wherever they stand: the main spec, keeper.js:37, the e2e and unit comments and titles, and the part 5 spec;
- the seven drafts written as entries in docs/limitations.md, each with a README line, their Approved lines naming the user's picks U298 to U300 (with the options' words) and chief's C561 to C564, C564 widened by C566 (the panel's voice line "hidden", not "gone");
- every slice's wording finding, each checked against the code first (the spec's §2.1 to §2.4 lines and references, the main spec's §4.2 and §11.5, the panel's count only while a provider's voice is first, C566's citation, the hold, the e2e's description, ahead.js's header and comments, the test comments about old code);
- tests: a full phone's delete not held by a piece passed over (rf-opus T1); a full disk that refuses the delete too (rf-haiku-src F3, the as-built behaviour: the run fails, the old clips stay until a run with room); an ability switched off gives no first voice (rf-haiku-spec5-3 8); the full-phone test's wait naming its failure (rf-haiku-test F2).
Put to chief (Q-CR under "Waiting for the user"), as known limitations: on a full phone each return to annai spends one making request whose clip can't be kept, and on a disk that refuses deletes (WebKit's, by the store's own probe, not yet on a phone) the old voice's clips stay until room is freed (rf-haiku-src F1, F2; rf-opus P2 measured the first and called it not an issue, but a traveller meets it); a piece whose making failed is asked again only at the next look, and a look that came during a run that then failed is dropped (rf-haiku-spec5-1 B1; the run's own rule: a voice that fails costs two requests a look, not a loop).
Not taken: rf-haiku-src's step back, deleting the clips no piece names at each run's start (fewer lines, but a switch back to the old voice loses its kept clips and a new voice that can't make any leaves none: the design check's delete turn stands; the Opus review and the design check both call the part settled); the passed-over retry as a timer (the loop the design check removed).

## Row histories moved from progress.md (2026-12-19)

The state cells of four plan-ahead rows, moved here word for word when docs/progress.md was cleaned up (the user, 2026-12-19: "cleanup / archive their progress file so they don't explode their context"). Each row in docs/progress.md keeps its part, its state, where it stands and the user's words; read it first.

### part 2: the moments

released dcb8ed2ba (BUILD 9aba7ce8c8c9, 2026-12-01 11:02 PST; smoke 10 of 10; Closed); open: the named model's rerun (after 2026-12-02 00:00 PST) and the user's answers; history: built (plan-ahead-2-next, 2f0b39c22..f34092cbc: check 7108/7108, e2e 279 passed, size 3776.3 of 3765 KiB); final review (Fable high: merge after small fixes) and seven Haiku slices (each merge after small fixes); the real check on Gemini (plan-ahead-2-real-report.md, machine-only; the free keys' daily cap cut it to 1 to 3 runs a cell on gemini-3-flash-preview, repeated on 3.5-flash-lite as a labelled substitute): every moment got a word on the named model (0 of 27 silent), the late end on coming back reached the traveller 12 of 12; failed: with the Quiet personality nobody spoke (4 of 6), a card's place lost through the gate with Koe up, Koe inventing a seat or a view on arriving, no history at a sight, no place to eat when setting off, the ordinary ask never loading the skill, an end minutes after arriving; fix round 1 done (833952318..d1867305f: annai's own end line when her turn only sleeps, the card's place in the note Koe reads, no end within 20 min of the arrival, the add-to-plan line in her core instructions, firmer skill lines; unit 7120/7120, e2e 277 passed and 2 that pass alone, size 3775.3 of 3765 KiB); re-reviewed (Opus xhigh: one more round; six Haiku max slices, one not ready: an end Koe · Realtime only sleeps through still gets no word); the second real check (plan-ahead-2-real2-report.md, machine-only; the named model's free day was gone, so 82 runs on gemini-3.5-flash-lite as a labelled substitute and Koe · Realtime on gemini-3.8-live): a word at every end 32 of 32, Quiet's line 10 of 10, cards keep their place with Koe up 13 of 13, no end minutes after an arrival 10 of 10 (the 25-minute control 6 of 6), the ordinary ask writes a whole plan item 10 of 10; still failing: history at a sight (not testable without a page fetch), where to eat on the drive, Koe's first line at a sight, and with Live the same words twice (5 of 6); a skill read with a `file` it doesn't have never reached her (19 of 71 runs, on main too); fix round 2 done (28f5d82df..ff68d527d, Sonnet xhigh: one rule, `letGo`, for an end owed in every mode, Koe · Realtime included; the 20-minute rule out pending Q-BM; the card's place without words; a skill file that isn't there answers with the skill's text, on main too; unit 7123/7123, size 3775.8 of 3765 KiB; the doubled words with Live traced to the gate's own reply, "use tell_koe", which invited the same words again: the main session's touch 935b7381b, on main too); re-reviewed (Opus xhigh and seven Haiku max slices, each "merge after small fixes": a test name, Koe's arrival sentence, test and spec words; the step back: every round's findings in the path of an item's end, and one more defect there, confirmed in the code: an end and another reminder in one wake during quiet hours wake her at quiet hours' end with the end's words); RULES' step back taken: a Fable high design check of the end's path (plan-ahead-2-design-fable.md, machine-only): the part is needed, its state is not: every round's findings were the hand-over of an end's words to a model's wake, kept owed until she speaks (four holders found by the rounds, a fifth by the check: the wake record taken up after a dead page); the main session takes its option 2: annai says its own line at every end, at once, in every mode, and Shiori is woken only to add an idea, owing nothing, when the end fired alone, online, in the open conversation, with 45 minutes or more free or nothing more today (Q-BN); built (935b7381b..e22f1a32c, Opus xhigh, plan-ahead-2-build3-brief.md, with round 2's words and tests fixes: `letGo` and its exceptions gone, every end annai's line in no wake, the add-on a `fleeting` wake owing nothing when `Firing.spare`; unit 7126/7126, size 3775.1 of 3765 KiB; plan-moments e2e 87 passed / 3 skipped, the eleven specs 278 passed / 1 flaky); a `fleeting` add-on still taken up after a dead page (no field on the wake record tells it apart): a Deferred entry at the merge; reviewed (Opus xhigh: merge after small fixes, no path holds, loses or repeats annai's line, simpler than before; fifteen Haiku max slices: fourteen merge after small fixes, one not ready: with a Live session open and voiced the end's line was a card only); fix round 4 done (main merged in, ce158e1b8; d40400a63..c29d5ef8f, Sonnet xhigh: the end's line said under a voiced Live session through the path a piece takes, the user's pick for pieces, "annai, as written"; a `fleeting` add-on never kept for another conversation and dropped silently by the hourly limit; after quiet hours no reminder repeated; "Leave by" only while ahead; "alone" pinned per conversation; unit 7155/7155 on a rerun, size 3776.9 of 3765 KiB; e2e 87 + 290 passed); re-reviewed (Opus xhigh and twelve Haiku max slices, each merge after small fixes: an end's line recorded as said with the iPhone's sound still locked, a waiting add-on sent again when the page comes back in Live, the held wake's "already shown" note missing in Live, "Leave by" against her words for 30 s, words and tests; Opus's step back: annai's line draws no repeat finding, the add-on does, each place a wake can wait needing a let-go: no more hunting, the count goes into Q-BN); the last fix round done (ac834e094..176f5f8a5, Sonnet xhigh, plan-ahead-2-fix5-brief.md: one rule for annai's own line, `asWritten`, so an end with the iPhone's sound not yet unlocked is a silent card, as a piece is; an add-on waiting when a Live session closes as the phone locks is let go; the held quiet-hours wake's "already shown" note reaches Koe · Realtime; "Leave by" and her words on one boolean; unit 7161/7161, size 3778.0 of 3765 KiB; e2e plan-moments 87 passed / 3 skipped on a rerun (webkit :214 timed out once in its setup under load, 12 of 12 alone on the head and on c29d5ef8f), fourteen specs 290 passed); its re-read (Opus xhigh and seven Haiku max slices, plan-ahead-2-rereview5-*.md, each merge after small fixes: no code fault; words, four comments and four test fixes; the add-on's close rule kept as built, its words to it; an add-on that went in while the page was away taken up at the next page-back (Opus F1, probed) into Call 26's Deferred entry and Q-BN's count; Q-BO 2 asked); the words and tests pass done (b4a8e9149..b4f4532c6, Sonnet xhigh, plan-ahead-2-words6-brief.md: no behaviour change; unit 7162/7162); merged into main 2486194f1 with its limitations (chief's C366 to C368, two Deferred) and the size budget 3779 KiB (6dabe6bcc); the pass's five Haiku re-reads and the main session's words from them, re-read by two more Haiku (the three skills now name the carriers: a flight, train, ferry, bus or coach); gates on main: check 7162/7162 at 3778.8 of 3779 KiB, whole e2e 2314 passed / 26 skipped / 0 failed / 0 flaky, and after the skill words plan-moments, plan-ahead and live-koe 65 passed; the worktree removed (its .superpowers in worktree-evidence); pushed on chief's OK (C370) and released; chief's decisions with it: C371 (Q-BM (a)) and C372 (Q-BO (a)), written in docs/limitations.md; then the named model's rerun after its quota returns (2026-12-02 00:00 PST) with the web plugin (the add-on: an idea added, annai's line repeated, a sleep); Q-BJ, Q-BK 2 and Q-BM wait for the user or chief

### part 2: an item's end with no arrival condition

released: U195 with U245 in 9477b1834 (2026-12-05), C475 in 8fdaa4d60 (BUILD 13824265d3dc, 2026-12-06 02:21 PST; chief's OK C484; smoke 10 of 10; Closed), Q-BU accepted (C485) and written; the src comments' "given there" done with addon-late-next (released ac5505204, 2026-12-06); left: part 3's named-model cell on a later named-model day. History: built 12:12 to 12:42 PST 2026-12-02 (an Opus xhigh builder, brief .superpowers/briefs/end-anywhere-build-brief.md, worktree .claude/worktrees/end-anywhere-next from main b9ac93cc2; 0a476ca23..f19ed375e: unit 7210/7210, size 3798.9 of 3799 KiB, the four plan e2e specs 134 passed / 1 skipped / 1 failed under load (plan.spec's reload in WebKit, 5 of 5 alone); hand-back end-anywhere-handback.md, with proposed limitation words and Calls 1 to 8); final review done about 12:50 to 13:10 PST (a Fable high agent and nine Haiku max slices, brief end-anywhere-review-brief.md, reports end-anywhere-review-*.md: each merge after fixes, the code's gate right for what it reads; the main session's calls in docs/progress/plan-ahead.md, "U195's build and its final review": the hold back to moving fast only, the user's words; Q-BR for chief, Q-BS for the user's card; tally lines written); fix round 1 done 13:10 to 13:41 PST (its last commit 13:38) (a fresh Opus xhigh fixer, brief end-anywhere-fix1-brief.md, hand-back end-anywhere-fix1-handback.md; 49539faad (main merged in) ..ab720eb2e: the hold reads moving fast only, so a car after the end hears the line about a minute after parking; the add-on after a switch, a drive's first half minute and a name-only place pinned; the skills' end sentence; the part 2 spec states the gate once, in §2.1; unit 7212/7212, size 3798.7 of 3799 KiB, the four plan e2e specs 133 passed / 1 skipped / 2 failed under load in WebKit, 6 of 6 alone; the meal bullet and the add-on sentence wait for the rerun's counts); its re-review from 13:44 PST (an Opus xhigh agent and twelve Haiku max slices, brief end-anywhere-rereview1-brief.md): all thirteen in by 14:01, each merge after fixes (one as is), all words (the hold's shapes drawn wider than the sensor holds them, the part 3 spec's test list, the README's long copy, stale line references), no code or test finding, no step back (wording); the calls in docs/progress/plan-ahead.md, "The re-review of fix round 1"; Q-BR's text corrected to the sensor and now quotes the option's example for chief's judgement; fix round 2 (words only) from 14:00 PST (a fresh Opus xhigh fixer, brief end-anywhere-fix2-brief.md, with the test titles and the meal bullet sent after); the real rerun done by 14:07 (end-anywhere-real-report.md, machine-only; the named model answered 0 of 14, so substitute only: history at a sight 4 of 6 on the branch against 0 of 6, where to eat 0 of 36 set-off runs on both trees, so the meal bullet's review words join fix round 2; the default personality's add-on an idea 6 of 6; the calls in docs/progress/plan-ahead.md, "The U195 rerun's calls"); the named model's cells after 00:00 PST; fix round 2 done 14:00 to about 14:18 (ab720eb2e..da45ff31a: the hold's shapes as the sensor holds them in every place, the README's gate in one sentence with the hour, the part 3 spec's test list, Q-BR and Q-BS marked open, timings with sources, line references, three test titles, the driving companion's meal line and its pins; unit 7212/7212, size 3798.7 of 3799 KiB; hand-back end-anywhere-fix2-handback.md; Q-BR's words aligned with the spec's draft by the main session); its re-read 14:19 to about 14:38 PST (an Opus xhigh agent and nine Haiku max slices, brief end-anywhere-reread2-brief.md, reports end-anywhere-reread2-*.md): each merge after fixes, all words but two (the meal line after a planned lunch; a drive's first half minute past a place, into Q-BR as a shape with an option (b)); the step back: every round's findings in the end's hold, the sensor's rule copied into five places and each copy drifted; the calls in docs/progress/plan-ahead.md, "The re-read of fix round 2", calls 22 to 33; Q-BR rewritten compactly (the traveller's sentence, the exact rule pointed to the spec's §2.1); tally lines written; the whole e2e on da45ff31a 2335 passed / 26 skipped / 1 failed (webkit timeline.spec.js:1085, untouched, 5 of 5 alone); fix round 3 (words and the meal line) done 14:42 to about 15:10 PST (a fresh Opus xhigh fixer, brief end-anywhere-fix3-brief.md, hand-back end-anywhere-fix3-handback.md; da45ff31a..71f775cb3: the sensor's rule once in the part 2 spec's §2.1, each part probed; the traveller's sentence word for word in 13 spec places and the README's form; a place picked on Driving; the meal line only when that meal isn't in today's plan, its pin failing on the old words; unit 7212/7212, size 3798.7 of 3799 KiB); on hold from 14:57 PST to Sat 2026-12-05 about 15:10 PST (chief's order of work, not the user's words: account a's rest went to the user's cas release; the session resumed on account d, chief's order of Sat 12-05: the U195 work first after phone reports, then this file's next); its re-read done Sat 2026-12-05 15:07 to about 15:35 PST (an Opus xhigh agent and nine Haiku max slices, brief end-anywhere-reread3-brief.md, reports end-anywhere-reread3-*.md: words, and the on-the-day skill's meal line, which had the condition call 29 fixed in the driving one; no code or assertion finding; the step back: words again in the end's hold, the drift from the sentence's 13 copies, so the copies go to five; the calls 34 to 41 in docs/progress/plan-ahead.md, "The re-read of fix round 3"; Q-BR's words corrected on main, its options unchanged); fix round 4 (words and that meal line) done 15:36 to about 16:00 PST (a fresh Opus xhigh fixer, brief end-anywhere-fix4-brief.md, hand-back end-anywhere-fix4-handback.md; 71f775cb3..c15802a0a, and the main session's baf7dd4f8 putting the main spec's whole sentence in §11.3's gate definition: the sentence whole in five places, pointers in nine; §2.1's changed sentences each probed; the on-the-day meal line with the driving one's condition and a pin failing on the old words; unit 7212/7212, size 3798.7 of 3799 KiB); its re-read done 16:03 to about 16:20 PST (an Opus xhigh agent and nine Haiku max slices, reports end-anywhere-reread4-*.md: words and tests' titles; one real gap, an eaten meal in no list she is given, so both meal lines now check /trip/plan/; two finds outside the branch, a Deferred entry and an open row); the main session's words from it on the branch (ad4b68c48 and the meal-lines commit) and on main (Q-BR); docs/progress/plan-ahead.md, "The re-read of fix round 4"; the check on f79183e44: unit 7212/7212, size 3798.7 of 3799 KiB, exit 0; the re-read of those words done 16:31 to about 16:50 PST (an Opus xhigh agent and three Haiku max slices, reports end-anywhere-reread5-*.md: small words, taken in df03e1b69; the meal lines check today's items; part 2's quiet before the next reminder, found in rounds 3 to 5, goes to its own open row for a design check, the Deferred entry folded into it); beside it the named model's rerun on Gemini (a Sonnet high agent, brief end-anywhere-real2-brief.md: the spec's gate before merge, with the meal controls); the check on df03e1b69: unit 7212/7212, size 3798.7 of 3799 KiB, exit 0; U244 and U245 answered by the user Sat 2026-12-05 about 20:00 PST (both option (a); under "Waiting for the user"): U244's entry and three widenings written on the branch in U245's form (925384754); U245's change built about 20:28 to 20:52 PST (a fresh Opus xhigh agent, brief end-anywhere-u245-brief.md, hand-back end-anywhere-u245-handback.md; 02f4c0a16..8e449a6bd: `CHECK.ended` passes `endWords`' `spare` through, no reader assumed the arrival; tests flipped and two added, each shown failing on 925384754; the specs, README, comments, the on-the-day skill's end paragraph and the marks to the answers; unit 7213/7213, size 3798.7 of 3799 KiB; the four plan e2e specs 135 passed / 1 skipped); its review from about 20:54 PST (an Opus xhigh agent and ten Haiku max slices, brief end-anywhere-review6-brief.md, reports end-anywhere-review6-*.md) with df03e1b69's words, U244's entries and main's docs since 5d8c49cdf: all in by about 21:12 PST, each merge after fixes (s7 as is), words and pins, no code fault; three shapes the options didn't show go to chief as Q-BT (under "Waiting for the user"); the calls in docs/progress/plan-ahead.md, "The review of U245's build"; the entries' words by the main session (a65538895); fix round 7 (words and pins, a fresh Opus xhigh fixer, brief end-anywhere-fix7-brief.md, hand-back end-anywhere-fix7-handback.md) done about 21:13 to 21:34 PST (71c60eef8..3e5fe125e: the end's wake says "and the user is there"; both meal lines' parentheses rewritten whole; §7 copies five entries word for word; references, attributions and pins, a no-arrival pull-out among them; unit 7213/7213, size 3798.8 of 3799 KiB; plan-moments e2e 31 passed / 1 skipped); its re-read about 21:37 to 21:55 PST (an Opus xhigh agent and eight Haiku max slices, brief end-anywhere-reread7-brief.md, reports end-anywhere-reread7-*.md: each merge after fixes, all words, no code fault; the main session's entry words 4aa0c7a46; the calls in docs/progress/plan-ahead.md, "The re-read of fix round 7"); fix round 8 (words and pins, a fresh Opus xhigh fixer, brief end-anywhere-fix8-brief.md, hand-back end-anywhere-fix8-handback.md) done about 21:57 to 22:14 PST (6855feec9..1f56b80a8: "still there" becomes "there" in the watch row and three skills' end lines, with pins, quotes and counts; the part 2 spec's seven copies word for word; Q-BT numbered; unit 7213/7213, size 3798.9 of 3799 KiB; plan-moments e2e 31 passed / 1 skipped); its re-read about 22:15 to 22:30 PST (an Opus xhigh agent and five Haiku max slices, brief end-anywhere-reread8-brief.md, reports end-anywhere-reread8-*.md: each merge after small word fixes, no code fault), the main session's last words from it (3afa6f719) and one Haiku max re-read of them; **merged into main dda25d920 (2026-12-05 22:30 PST)** with U244's entry and widenings (worktree evidence in .superpowers/worktree-evidence/end-anywhere-next/); gates on main: check 7213/7213 at 3798.9 of 3799 KiB, whole e2e 2335 passed / 26 skipped / 1 failed (WebKit plan.spec.js:500, untouched, 5 of 5 alone); the worktree removed and the branch deleted; **released 9477b1834 (BUILD e1172f4674b8, 2026-12-05 22:49 PST; chief's OK C474; smoke 10 of 10; Closed)**; open after it: C475's small build (Shiori's idea also at a stop with a piece when annai didn't see the arrival) built about 22:51 to 23:46 PST with the quiet's drop (a fresh Opus xhigh builder, worktree .claude/worktrees/piece-idea-next from main b8916dddb, brief piece-idea-build-brief.md, hand-back piece-idea-handback.md; 9962705c9..ee4f70c29: `CHECK.ended` clears `spare` only when the item has a piece and its arrival fired, `#deliver`'s piece check gone; the on-the-day skill's end paragraph; `endWords`' quiet line deleted; unit 7216/7216, size 3798.8 of 3799 KiB; the four plan e2e specs 134 passed / 1 skipped / 1 failed, WebKit plan-moments.spec.js:406 under load, failing on b8916dddb too and 5 of 5 alone), the entries by the main session (626d2efed: C475 in U244's entry and C374 with the switch edge, the quiet's clause gone, U192's rule as its own entry); its review about 23:48 to 00:20 PST (an Opus xhigh agent and eight Haiku max slices, brief piece-idea-review-brief.md, reports piece-idea-review-*.md: each merge after fixes; one behaviour fix at source, the idea held only after a piece given at that place, which the arrival record's place already allows, so 626d2efed's switch edge goes; the entries in that form 78221eadf; the calls in docs/progress/plan-ahead.md, "The review of C475 and the quiet's drop"); fix round 1 done about 00:23 to 00:47 PST 2026-12-06 (a fresh Opus xhigh fixer, brief piece-idea-fix1-brief.md, hand-back piece-idea-fix1-handback.md; 9e6bf4193..ba9275595: `madeAt` in live.js, `Moment.fired(id, place)`, the idea held only after a piece given at that place, `#spent` through the same helper; the switch test flipped, a reload pin; the words; unit 7217/7217, size 3799.0 of 3799 KiB; the four plan e2e specs 134 passed / 1 skipped / 1 failed, the known WebKit flake plan-moments.spec.js:406, 3 of 3 alone); its re-read about 00:49 to 01:06 PST (an Opus xhigh agent and six Haiku max slices, brief piece-idea-reread1-brief.md, reports piece-idea-reread1-*.md: the code right; five readers found the stand-in's rare edges, one known limitation for chief as Q-BU (under "Waiting for the user"); the entries say "the item's last arrival" with the edges open, 8238a690e); fix round 2 done about 01:08 to 01:25 PST (a fresh Opus xhigh fixer, brief piece-idea-fix2-brief.md, hand-back piece-idea-fix2-handback.md; 387b316d9..d34e155a0: a reload pin that fails when #recall drops the place; the words read "the item's last arrival", its four edges named once with a pointer to Q-BU; README:58 and :59; titles; unit 7218/7218, size 3799.0 of 3799 KiB; plan e2e 134 passed / 1 skipped / 1 failed, WebKit plan-ahead.spec.js:483 under load, 5 of 5 alone) and the main session's 3f2e34d87 (the part 3 draft); its re-read about 01:25 to 01:45 PST (an Opus xhigh agent and two Haiku max slices, brief piece-idea-reread2-brief.md, reports piece-idea-reread2-*.md: words only, taken by the main session in 5a9e95663, re-read by one Haiku max and its last word taken in 067e88423); **merged into main 66cb6c362 (2026-12-06 01:57 PST)** (worktree evidence in .superpowers/worktree-evidence/piece-idea-next/); gates on main: check 7218/7218 at 3799.0 of 3799 KiB; whole e2e 2333 passed / 26 skipped / 3 failed (WebKit drive.spec.js:108, phone-ui.spec.js:230, phone-fit.spec.js:67, untouched, 15 of 15 alone); the worktree removed, the branch deleted; the push request sent to chief for 9477b1834..8fdaa4d60 (hook passed); C476's and C477's entries written on main (b8916dddb, with a README clause for C477);  the named model's rerun (end-anywhere-real2-brief.md) has its substitute cells done (gemini-3.5-flash-lite, the tree before U245: the user's own flow gets the line at 13:04:05, a car at 13:11:05, a drive past nothing; a place to eat named 0 of 6 on the branch and 0 of 6 on main as they set off, and 0 of 6 at the add-on's meal line in each case, reading /trip/plan/ in 0 of 36; the default personality's idea 6 of 6; history at a sight 6 of 6, none invented) and ran the named model's cells after its quota returned (done about 00:39 PST 2026-12-06; report end-anywhere-real2-report.md; docs/progress/plan-ahead.md, "The rerun on Gemini after U195": the meal line's place card on the named model 2 of 3 on the branch against 0 of 4 on main, controls 0; no skill words change; part 3's cell left for a later named-model day); then the push request, the gates and the push request; beside it the real rerun on Gemini (a Sonnet high agent, brief end-anywhere-real-brief.md: a control on main first, the substitute now, the named model's cells after its quota returns at 00:00 PST; Koe · Realtime's 8 s and the named model's first-words time are its looks). The 2026-12-02 side note's open call (a hold of 5 minutes after moving fast ended, `sameDrive`) is closed: fix round 1 took that hold out, and the gate reads only the moment's activity (the re-read of 2026-12-05, s10 F4). Planned then as a small build after part 3's merge (account a), with its tests, and part 2's rerun findings with it (2026-12-02, plan-ahead-3-real-report.md, substitute model; docs/progress/plan-ahead.md, "The real check's calls"): no history at a sight 0 of 6, where to eat on the drive 1 of 6, the Quiet personality adding an idea 6 of 6, Koe · Realtime silent 8 s in 4 of 6 add-ons (which turn, a look), and the named model's "no output started in time" (a look); from part 3's rerun (docs/progress/plan-ahead.md, "The rerun's calls"): on the named model, whether swap_place's clauses move it (it offered and asked 10 of 10 in the real check) and the hours hand-check (13 of 49 written hours not in her results on the substitute); skill words measured by a real rerun (the user's own flow: park, pocket the phone, open annai at 13:04 at the diner: the line; a drive past: nothing); Q-BK 2's known limitation narrows to what is left (GPS off, an item with no place or no end)

### part 3: alternatives

spec written (2026-12-01 11:07 to 11:28 PST, an Opus xhigh agent, read-only, brief .superpowers/briefs/plan-ahead-3-spec-brief.md: docs/superpowers/specs/2026-12-01-plan-ahead-3-alternatives-design.md); its spec check done 11:29 to 11:43 PST (a fresh Opus xhigh agent and a Haiku max: the shape is the simple one; three claims wrong against the code: the swap merged the place, Undo after her swap took back her whole run, a place reached after the item's end gets no arrival); the main session's calls in docs/progress/plan-ahead.md (Part 3); revised from them 11:45 to 11:57 PST (an Opus xhigh agent, plan-ahead-3-spec-rev-brief.md; a237abb71); Q-BP 1 to 7 under "Waiting for the user"; built 11:59 to 12:41 PST (an Opus xhigh builder, worktree .claude/worktrees/plan-ahead-3-next, branch plan-ahead-3-next from a237abb71, brief plan-ahead-3-build-brief.md; 03f43e357..f815903af: unit 7182/7182, plan-alternatives, roundtrip, plan-ahead, plan-moments and plan e2e 155 passed / 1 skipped / 0 failed, size 3793.3 of 3779 KiB (+14.5); Q-BP 1 and 2 in their recommended forms, marked pending; hand-back plan-ahead-3-handback.md); final review done 12:43 to 12:56 PST (a Fable high agent and seven Haiku max slices: each merge after small fixes; the main session's calls in docs/progress/plan-ahead.md, Part 3, "The build and its final review"); fix round 1 done 13:02 to 13:43 PST (a fresh Sonnet xhigh fixer, brief .superpowers/briefs/plan-ahead-3-fix1-brief.md, hand-back plan-ahead-3-fix1-handback.md; c3d1f5c8b..24cce7b37: all ten calls landed, each new test failing before its fix; unit 7184/7184, the five plan e2e specs 157 passed / 1 skipped / 0 failed in both engines, plan-alternatives three times over 60 of 60; size 3794.9 of 3779 KiB; two fixed request windows in agent-pdf-refused retuned for the new words, with a proposed test-only deferral); re-reviewed 13:45 to 14:03 PST (an Opus xhigh agent and nine Haiku max slices, brief plan-ahead-3-rereview1-brief.md, each merge after small fixes: one code fault, probed (a rename or a same-point swap as the car drives back through a place it arrived at says the new piece with no stop: the time-inside count and the spent rule judged the same place two ways), the rest words and tests; the main session's calls in docs/progress/plan-ahead.md, "The re-review of fix round 1"); fix round 2 done 14:04 to 14:32 PST (a fresh Sonnet xhigh fixer, brief plan-ahead-3-fix2-brief.md, hand-back plan-ahead-3-fix2-handback.md; 10a669b01..a2759a411: the six calls landed: the arrival's time inside kept for the spent rule's place (lat, lng and name), the refused tap's toast true for both causes (a new sentence in four languages), the words for a place with only a name, the offline e2e counting the page's own requests to the model, agent-pdf-refused's windows relative to the request's own base, the words; unit 7186/7186, the five plan e2e specs 157 passed / 1 skipped, plan-alternatives three times over 60 of 60; size 3795.2 of 3779 KiB); its re-review 14:33 to about 15:00 PST (an Opus xhigh agent and eight Haiku max slices, brief plan-ahead-3-rereview2-brief.md): Opus merge as is, the slices merge after small fixes (words); one more rare fault, probed by Opus and again by a slice, in the arrival's place state (a count from before a spent stretch still standing when the place comes back to the one it last counted: the café's piece said as the car drives through it), and a name-only place swapped in after its item's start says no piece (Q-BP 9); RULES' step back: a design check of that part 14:45 to 15:13 PST (a fresh Fable high agent, read-only, probed; plan-ahead-3-design-fable.md): the part is needed, its time-inside memory across a plan change is not; its design C2 (at every plan load the plan's one-time watches start with no memory, and the stored point goes: +1 line, -2) taken by the main session (docs/progress/plan-ahead.md, "The re-review of fix round 2 and the design check"); fix round 3 done 15:16 to 15:35 PST (a fresh Sonnet xhigh fixer, brief plan-ahead-3-fix3-brief.md, hand-back plan-ahead-3-fix3-handback.md; 02f320863..eb8e42850: C2 held as the design check said, its tests P1, P2, P3 and a control; the words of every slice; unit 7189/7189, the five plan e2e specs 157 passed / 1 skipped, plan-alternatives three times over 60 of 60; size 3795.5 of 3779 KiB); landed at chief's mark on account c (15:36 PST); on account a from about 03:05 PST 2026-12-02 (chief's move, no cap): re-review 3 done (an Opus xhigh agent and six Haiku max slices, 03:10 to about 03:30 PST, each merge after small fixes: C2's cost wider than put to chief, so fix round 4 takes the design check's exact variant, the count kept unless the watch's own place changes; the cost withdrawn), and beside it the real check on Gemini with part 2's named-model rerun done (a Sonnet high agent, 03:09 to 05:18 PST, plan-ahead-3-real-report.md: the named model completed 10 of 30 runs, the rest on the labelled substitute; swaps valid 18 of 18, no second item, the drink case 6 of 6; failing: told a place is full she offers and asks, in Japanese "what else" skips the stored places, no hours look-up before a switch, prepare-a-day leaves stops without other places); the calls for fix round 4 in docs/progress/plan-ahead.md ("The main session's calls (for fix round 4)" and "The real check's calls"); the review-yield tally lines of rounds 0 to 3 written. Fix round 4 done (a fresh Opus xhigh fixer, about 05:28 to 06:03 PST, brief plan-ahead-3-fix4-brief.md, hand-back plan-ahead-3-fix4-handback.md; 565be4b41..639c4bc02: the count kept unless the watch's own place changed (one `samePlace` shared with `#spent`), its three tests failing on eb8e42850; linger pinned; the words; call 4's three clauses in swap_place's description, 730 to 910 characters; unit 7192/7192, the five plan e2e specs 157 passed / 1 skipped in both engines, plan-alternatives three times over 60 of 60; size 3796.3 of 3779 KiB); the native re-read done (an Opus xhigh agent: eight rows taken, written by the main session in e33567908 with a glossary row; the string files' 66 unit files 1299/1299, the strings check clean). Re-review 4 done (an Opus xhigh agent and eight Haiku max slices, 06:15 to about 06:45 PST, brief plan-ahead-3-rereview4-brief.md: an arrival count outlives its item's window when the item moves later at the same place, on main too; RULES' step back answered by removing that state, no second design check), and beside it the rerun on Gemini (a Sonnet high agent, 06:15 to 07:45 PST, plan-ahead-3-real3-report.md: its control failed, so it shows the clauses break nothing, not that they moved her; the clauses stay; hours her results don't give, 13 of 49, are read on the user's own model first); the calls for fix round 5 in docs/progress/plan-ahead.md ("The main session's calls (for fix round 5)" and "The rerun's calls"); the tally lines of round 4 written. Fix round 5 done (a fresh Opus xhigh fixer, about 07:50 to 08:12 PST, brief plan-ahead-3-fix5-brief.md, hand-back plan-ahead-3-fix5-handback.md; b4bc73bd6..2ff9a7963: a new fix outside the item's arrival window starts the count over, its two tests failing on a38610b0f; a booking and a trip.json write during a walk-in pinned; the words; the refused toast says nothing was switched, a new key with its three translations; unit 7194/7194, the five plan e2e specs 157 passed / 1 skipped in both engines, plan-alternatives three times over 60 of 60; size 3796.8 of 3779 KiB). Re-review 5 done (an Opus xhigh agent and six Haiku max slices, 08:13 to about 08:45 PST: with no fix of now between the old window and the moved one, the count still outlives its window, probed by five of seven; the rest words and tests); the whole e2e on 2ff9a7963 2328 passed / 26 skipped / 6 failed, the six in timeline.spec.js and failing on main too (seeded chats that straddle a month boundary since 2026-12-01; the test fix, a Sonnet xhigh agent, merged into main 48f74e43a, test only: the old chats seeded on the 15th of named months, and a seventh date-bound test's width search widened for cards whose dates carry their years; timeline.spec.js 323 passed / 1 skipped on its branch and again on main 48f74e43a, shown failing on the old fixtures and passing on the new at twelve fake dates; its Calls to confirm: a daylight-saving zone moves the 30-day line by up to an hour, Not an issue (the tests run in UTC; no traveller sees an hour's shift in which day gets the first heading); the 500-chat test once over its limit on WebKit under three runs' load, Not an issue unless it recurs); the tally lines of round 5 written. RULES' step back (the count's third round after the first design check): design check 2 done (a Fable high agent, read-only, about 08:47 to 09:50 PST, plan-ahead-3-design2-fable.md, 28 probes through the whole live engine): the count and its memory across plan loads are needed; its option (e), taken by the main session: the time inside holds nothing of the item's time, and starts over at the first fix after annai had lost them (no fix for more than 10 minutes, `FRESH_MS`, or GPS off and on); round 5's window clear goes; the window is read where the count is; its cost (after more than 10 minutes with no fix, a walk-in under 5 minutes old starts over) is the design's; the calls in docs/progress/plan-ahead.md ("Design check 2 and the main session's calls"). Fix round 6 done (a fresh Opus xhigh fixer, about 09:53 to 10:18 PST, brief plan-ahead-3-fix6-brief.md, hand-back plan-ahead-3-fix6-handback.md; 876cdc6cb..3fbc11a7d: option (e) as the check wrote it, its ten tests (seven failing on 2ff9a7963, three guards each failing under its named mutation), the six words-and-tests calls; unit 7204/7204, the five plan e2e specs 157 passed / 1 skipped in both engines, plan-alternatives three times over 60 of 60; size 3797.9 of 3779 KiB). Re-review 6 done (an Opus xhigh agent and seven Haiku max slices, about 10:19 to 10:45 PST, plan-ahead-3-rereview6-*.md: code merge as is, the rest merge after small fixes; the design's answer landed as written; no finding lands in the count again: each is the wording of the design's decided rules or older behaviour, so no step back); the calls in docs/progress/plan-ahead.md ("The re-review of fix round 6"); its tally lines written. Fix round 7 done (words and one test, a fresh Opus xhigh fixer, about 10:48 to 11:05 PST, brief plan-ahead-3-fix7-brief.md, hand-back plan-ahead-3-fix7-handback.md; 3a44a55bd..2ae498abb: a GPS switch-off and on within 10 minutes pinned (it fails on 2ff9a7963 and with GPS off keeping the fix); the count's rule, its cost and what stays by design said the same in the code's comments, the specs and the lessons; unit 7205/7205, size 3798.1 KiB). **Merged into main b6586ec69 (2026-12-02 11:08 PST**; the README's conflict kept both lines), with its limitations in docs/limitations.md (chief's C374 to C377; the user's U198; a Deferred entry for the row's Undo after her switch, for every write of hers; the "next in the plan" Deferred entry widened to an item already begun) and a README line, and the size budget 3799 KiB. The re-read of round 7 (an Opus xhigh agent and six Haiku max slices, plan-ahead-3-reread7-*.md: words, and spec-2's S, about behaviour, kept as built; no step back) and the main session's words from it on main (9f2b272ac, 66498a32e); gates on main ea1cd88a7: check 7205/7205, whole e2e 2334 passed / 26 skipped / 0 failed / 0 flaky; on 66498a32e check 7205/7205 at 3798.4 of 3799 KiB; the re-read of those words (five Haiku max slices, plan-ahead-3-words7-reread-s1.md to -s5.md: words only) and the main session's words from it on main (docs/progress/plan-ahead.md, "The re-read of round 7's words pass"; Q-BQ put to chief). The re-read of those last words (three Haiku max slices, plan-ahead-3-words7b-reread-a.md to -c.md: words) and the main session's words from it on main, the last re-read of these words (docs/progress/plan-ahead.md, "The re-read of the last words"); check on 171ea04e3 7205/7205 at 3798.4 of 3799 KiB; the worktree removed (its .superpowers in worktree-evidence). **Released b9ac93cc2 (BUILD 7e77049c56d2, 2026-12-02 12:14 PST; pushed on chief's OK C401; smoke 10 of 10; Closed)**, with C402's limitation (Q-BQ) written after it. Open: Q-BP 9 and Q-BP 4's wider words with chief; part 3's measurements on the named model (swap_place's clauses, the hours hand-check) go with U195's real rerun. Still with chief: Q-BP 9 and Q-BP 4's wider words ("or is renamed"); C375's entry says "moves" until answered (never answered; restated on main as Q-EX under "Waiting for the user", 2026-12-15). Before that move: next, on account a (Wed 2026-12-02 03:00 PST), its re-review (an Opus xhigh agent and six Haiku max slices, brief plan-ahead-3-rereview3-brief.md, ready), then the real check on Gemini with part 2's rerun, the whole e2e, the native re-read of the new Japanese and Chinese sentence, the merge with the limitations (C374 to C377, and Q-BP 9 and the wider words once answered) and the size budget, the push request; it said whether its findings land in the arrival's place state again (then a design check of that part before any third round); then the real check on Gemini (after 2026-12-02 00:00 PST, with part 2's rerun) and the merge with the limitations (chief's C374 to C377)

### part 5: her voice made ahead

spec written 08:52 to 09:18 PST 2026-12-07 (an Opus xhigh agent, read-only, brief .superpowers/briefs/plan-ahead-5-spec-brief.md, report plan-ahead-5-spec-report.md: docs/superpowers/specs/2026-12-07-plan-ahead-5-clips-design.md, b1b20f4b4: a clip per piece, kept as a file under the trip's /offline/voice/ named by the hash of its voice and words, made by the pack keeper's look for the open trip, played by the voice path before any request; eight open questions, five proposed known limitations, all for after the check); its spec check done 09:20 to about 09:45 PST (a fresh Opus xhigh agent and a Haiku max, brief plan-ahead-5-spec-check-brief.md, reports plan-ahead-5-spec-check-opus.md, -haiku.md): the main session's calls in docs/progress/plan-ahead.md ("Part 5"), Q-CN for chief under "Waiting for the user"; the spec revised 09:37 to about 10:20 PST (an Opus xhigh agent, brief plan-ahead-5-spec-rev-brief.md, report plan-ahead-5-spec-rev-report.md; a9160e784: a run of its own, `VoiceAhead` in src/core/voice/ahead.js, holding the screen while it runs; a making time limit of the voice's wait plus a second per second of speech; a piece refused alone is skipped, a link failure ends the run; Q-CN 1 to 7 in their recommended forms, marked pending, with seven drafts; the main session takes its two deviations: a time-out skips a piece only once a later piece is made, and a look during a run asks one more at its end); built from 10:57 PST (an Opus xhigh builder, worktree .claude/worktrees/plan-ahead-5-next from main 7e777553f, brief plan-ahead-5-build-brief.md, hand-back plan-ahead-5-handback.md: e97d98a16..a8eff1b4b, seven commits; unit 7360/7360; size 3834.6 of 3813 KiB, the budget the main session's to raise; 15 e2e specs 326 passed / 1 failed, WebKit plan-moments.spec.js:407, 5 of 5 alone there and on main); its final review done (a Fable high agent and eleven Haiku max slices, brief plan-ahead-5-review-brief.md, reports .superpowers/briefs/pa5-reviews/: merge after fixes; the clip's key missed a voice's Extra request fields and base URL (a wrong voice kept), a piece too long blocked the rest, the keeper's tests racy on `unknown`, the offline spot after a reload untested in WebKit; the main session's calls in docs/progress/plan-ahead.md); fix round 1 done (an Opus xhigh fixer, brief plan-ahead-5-fix1-brief.md, hand-back plan-ahead-5-fix1-handback.md: 6f9e70e52..40616e2ca; clips kept with no log entry, so making them never reads as a change since a backup; the key holds the voice's address and Extra request fields; unit 7363/7363, the keeper's tests 40 of 40 under load, 15 e2e specs 327 passed / 0 failed; size 3838.2 of 3813 KiB; WebKit's no-fire was the test rig's geolocation); its re-review done (an Opus xhigh agent and nine Haiku max slices, brief plan-ahead-5-rereview1-brief.md, reports pa5-reviews/rr1-*.md: one more small round: the making requests were still traced in the trip, so a clip run still read as a change; a provider voice whose plugin isn't running would delete every clip; a stop the traveller is late for was sorted last; the calls in docs/progress/plan-ahead.md); fix round 2 done (an Opus xhigh fixer, brief plan-ahead-5-fix2-brief.md, hand-back plan-ahead-5-fix2-handback.md: 7a616b4ca..2a21f12dc; the making traced in the system's log; clips deleted only with the phone's own voice first by the config; a late stop keeps its place; unit 7365/7365, 15 e2e specs 327 passed / 0 failed; size 3840.5 of 3813 KiB; the Live e2e had never covered a kept clip, its timing fixed); its re-review done (an Opus xhigh agent and six Haiku max slices, brief plan-ahead-5-rereview2-brief.md, reports pa5-reviews/rr2-*.md: the Opus review found round 2's calls right and the findings of rounds 0 and 1 converged, with a design check as the gate for any later behaviour finding in that part; the slices found four more there (a stay's window, a run losing its voice mid-run, a browser with no speech engine, a 503 ending the run), so RULES' step back holds: no third fix round on that part); a design check of the clip run's rules done (a fresh Fable high agent, brief ahead-design-brief.md, report .superpowers/briefs/ahead-design-fable.md: the run kept its own answers where the plan watches had one, or carried one past when it was true; shape C, one small rebuild: the pieces and windows from the watches' shared `planOf`, no first voice makes and deletes none, delete only from the turn that finds nothing missing, two classes of failure; the calls in docs/progress/plan-ahead.md; Q-CQ for chief); the rebuild done (an Opus xhigh builder, brief plan-ahead-5-rebuild-brief.md, hand-back plan-ahead-5-rebuild-handback.md: 2367d67d3..8a8408d5b; planOf shared from plan-watches.js; Voice.phoneFirst, the carried wanted set and the finally clean-up gone; a stay wanted until check-out; a failed plan read deletes nothing; unit 7368/7368; 17 e2e specs 363 passed / 0 failed; size 3840.3 of 3813 KiB); its review done (an Opus xhigh agent and eight Haiku max slices, brief plan-ahead-5-rebuild-review-brief.md, reports pa5-reviews/rb-*.md: reaches the goal, as simple as designed; three edges of the one delete turn (a full phone, a passed-over piece, the voice changing during the read), each a few lines keeping the same-turn reading; the calls in docs/progress/plan-ahead.md); its fix round done 15:38 to 16:13 PST (an Opus xhigh fixer, brief plan-ahead-5-rbfix-brief.md, hand-back plan-ahead-5-rbfix-handback.md: 261291b09..c7cfcd69a; one local `drop` in the run: a full phone deletes what that turn's reading doesn't name and ends the run as a failure, no delete while a piece passed over in the run is still missing, the first voice read again and the stop checked before deleting; the phone-first e2e plays the kept clip again; the words, C159 and C163 restated with U298; unit 7371/7371; 17 e2e specs 393 passed / 4 skipped / 1 failed, the plan-moments lunch race (on the branch since the rebuild) made test-only on named mobile data, 20 of 20 alone; size 3841.4 of 3813 KiB); its re-review from 16:15 PST, done (an Opus xhigh agent and six Haiku max slices, brief plan-ahead-5-rbfix-rereview-brief.md, reports pa5-reviews/rf-*.md: merge after the words; the three edges right and as small as they can be; RULES' step back: no behaviour finding of the round lands anywhere new, the part settled, no further fix round; two shapes for chief as Q-CR; the calls in docs/progress/plan-ahead.md); its words round from 16:33 PST (an Opus xhigh agent, brief plan-ahead-5-words-brief.md: the answered marks, the seven entries with README lines, the slices' wording, four tests), done by 16:55 PST (its last commit; hand-back plan-ahead-5-words-handback.md: acc5a4943, 2b1b423be, f0fd2c99e; the seven entries with their Approved lines and README lines; each new test caught by a mutation; unit 7372/7372; size 3841.4 of 3813 KiB, unchanged); its re-read from 16:58 PST, done (eight Haiku max slices, brief plan-ahead-5-words-reread-brief.md, reports pa5-reviews/wr/: wording only, no behaviour finding, two test points; the entries' words closer to the code: the kept voice only with a provider's voice first, the past trip's voice going at a run's end or a full phone's refused write, the 10 s only with a provider's voice first); words round 2 from 17:13 PST, done by 17:29 PST (its last commit; hand-back plan-ahead-5-words2-handback.md: 7b05d44c7, 8e16da12b, 1031a968f; every re-read finding taken or answered; two tests tightened; unit 7372/7372, size unchanged); its re-read from 17:32 PST, done (six Haiku max slices on the round's own lines, brief plan-ahead-5-words2-reread-brief.md, reports pa5-reviews/w2r/: wording only; the main session's last words in ef05d6b45); **merged into main c18a3a0c7** (17:44 PST; README's one conflict kept main's recap clause and the branch's five lines; src and tests identical to the branch); size budget 3842 KiB (fe4105188, 3841.4 measured); gates on main fe4105188 green (npm run check 7372/7372 at 3841.4 of 3842 KiB; whole e2e 2354 passed / 26 skipped / 0 failed; three core files from the run's browsers deleted by name); the re-read of ef05d6b45 and the README resolution (wording, fixed on main in 6b622af22, its own Haiku re-read clean); left for the next words pass on these files: the pack's by-itself lines (README :25, :137; limitations :800, :801, :1730; :1723 has no such clause) don't say "while annai is on screen with the trip open" (on main before part 5): done in 84b05ce16 (keeper.js:266, re-read with voice-null-next's review); plan-watches.js:330, :571's comments still say "how far" for the end line (a code comment, so with the next change there); **released b9812d383** (2026-12-07, BUILD 45e79dbd5f51, chief's C568; Closed); left: the real check's second half done (18:36 to 18:47 PST 2026-12-07, a Sonnet xhigh agent, brief plan-ahead-5-real2-brief.md, report plan-ahead-5-real2-report.md, machine-only: Shiori on the substitute gemini-3.5-flash-lite, key line 9, Chromium, OpenRouter's free voice; one Prepare this day per language: one making request per piece, 6 of 6 English and 8 of 8 Japanese kept, every request under half its limit, Japanese's worst 0.487; none kept at her closing line (she writes the day's pieces in one call near her turn's end), all about 25 s (English) and about 100 s (Japanese) later: the C562 entry's "mostly kept by the time she is done" and the spec's draft 5 corrected to these counts (the main session's words); 0 re-makes, since nothing was rewritten after its clip, so a follow-up: a second tap after moving an item, per language (brief plan-ahead-5-real3-brief.md, key lines 10-11) after the free voice's day has cleared: done 13:06 to 14:25 PST 2026-12-08 (a Sonnet xhigh agent, on released c6f46b534; report plan-ahead-5-real3-report.md, machine-only): every clip under half its limit (English worst 0.358, Japanese 0.370; 17 of 17); kept at her closing English 10 of 10 (she wrote as she went), Japanese 0 of 7 (all kept 37 s later), the C562 entry and the spec's draft 5 given both counts (the main session's words); the brief's flow (lunch moved by hand, Prepare this day again) gave 0 rewrites and 0 re-makes: she answered "already prepared" in 1 to 2 calls and read nothing, 3 of 3 runs (Q-DB for chief); a seeded variant with pieces missing walked the day: 4 rewrites (3 naming the old time or lunch, 1 not), 5 making requests, 4 old clips deleted, 6 files for 6 pieces, no stray; the Japanese rate (7 a second against 5.9 to 6.8 measured) left, every request under half (the spec's rule); spent: OpenRouter 40, Gemini line 10 about 74, line 11 78; the free tier's per-minute limits cut 4 of 8 attempts (an error card each: the key's limit, not the app); a first English attempt hung 8 minutes with no turn end and nothing made, its cause unknown (an open finding: the harness then watched only for a turn's end, so an error card like the four later ones would have gone unseen; a model stream that stops after its first words ends by itself within 30 s, call.js's limit between pieces of output; a tool call that hangs is not ruled out): U312's real check watches error cards and a heartbeat, and a hang there is looked into; the main session's call on the Japanese margin: no change, by the spec's own rule (the factor changes only when a request passes half; the estimate's 7 Japanese characters a second measured 6.3 and 6.7 on this voice)), the user's phone check 4bo, chief's C572 and C573 written on main (their entries; the README line); the real check's first half done (a Sonnet xhigh agent, OpenRouter's free voice, brief plan-ahead-5-real-brief.md, report plan-ahead-5-real-report.md, machine-only: 28 of 28 making requests under half their time limit, Japanese the tightest at 0.47; a 128 kbit/s MP3, about 16 KB a second of speech, so 3.2 to 12.8 MB a day; kept clips said offline after a reload in Chromium and WebKit, Say it and a spot's circle; one WebKit play refused once in about 29 plays, not reproduced, for the phone check; WebKit's spot after a reload was the harness's geolocation, not the app), its second half (her patches in Prepare this day) on the free Gemini keys' next day; its merge no longer waits on Q-CN 1 (the user's U298, 2026-12-07). Before: spec writing from 08:52 PST. Before: agreed 2026-11-30 ("Text, then clips (Recommended)"; no music built in); after part 4

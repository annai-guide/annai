# Progress

The open work on annai, one row per part of every agreed design that isn't finished. Edited in place, and read whole
after every compaction, clear or restart, before saying how far anything is (agent rules, "Long work: the progress
file"). A row leaves the open list only as done, with its commit or release, or as dropped, with the user's words and
the date. History and reasoning live in the project's notes, not here.

## The goal, in the user's words

- The original brief (organized, not verbatim): `docs/vision.md`. A web-page tour-guide agent on the user's phone,
  local-first, open source, bring your own model.
- 2026-11-04, the interface redesign (timeline home): "a bit messy screens and tabs here and there"; "everything come
  back to the conversation screen"; "all conversation belongs to a trip. and trip showsup nicely on a timeline."
- 2026-11-14, the words: "the japanese words seems bit 不自然 feels like english translated to japanese not native
  japanese from feedback. Can you help make it more natual and how people will actually say?"; then "yeah proof read
  two chinese ones they also show similar translated vibes".
- 2026-11-29 (in the main session's tab, from the trip; spellings corrected): "…wanting to add feature for annai to pre-generate / pre-plan stuff for trips. using existing infrastructures I think can somewhat achieve this, just need some tooling to facilitate:" (the nine points, verbatim, are in the section "The user's asks from the trip" below).
- Standing (2026-11-12 on): "what I prefer is simple and robust solutions. Again that is #1 in our agent rules. DO NOT
  miss that. Clever design sometimes also means accept known limitations early in design phase to avoid scope creeps
  and bring in more vectors".

## Standing decisions

How the project is worked (not what gets built): the user's rulings, one line each with their words and the date (as the
transcripts date them). A line changes only on the user's word.

- **Releases ship when green**, without asking each time: "yes release as you go" (2026-10-19); "ok, keep going and release
  when green" (2026-10-23). The release itself (`annai-release <commit>` for a commit on origin/main with green gates, or a
  rollback to an earlier released one) runs under its own allow rule with that standing OK; tell the user after.
- **A push to this public repo needs the chief session's OK** (since 2026-11-16; supersedes "the agent can't push, the user
  runs the command"): run the privacy check with its output in the transcript: the pre-push hook on origin/main..main, which
  since 2026-11-16 (chief's decision) checks the added lines and messages twice, against the hand-kept list of real details
  (private host names added) and with claude-scrub's secret scan (the keys it harvests on this machine and key shapes; values
  never shown; a public string that must go out is named exactly in .superpowers/scan-expected.txt) and refuses when either
  can't run; message chief with the repo, the range and the result in one line, then a plain
  `git push origin main` (no --force, no --no-verify) on chief's OK; each push its own OK. The user (2026-11-16, to chief):
  "maybe let's change to push to public repo needs your ok? and you really only need to make sure the session did made sure
  no secrets are leaked to public repo before asking to push because all other opertions cause relatively low impact for the
  main branch github code" (RULES.md "Ops", agent-rules 373596a). Still the user's own word: a force push, anything posted
  outside, a new public repo. If auto mode denies a push with chief's OK, don't work around it: write the reason here and
  message chief once.
- **The time frame for the current builds** (in the main session's tab, 2026-11-19 ~18:08 PST): "realistically, you have until Sat morning as we will likely not need annai on Friday as that is just our arrival day." It cuts no scope (the no-deadline-pressure line below stands); it moves when the user's own phone checks start to Saturday morning, 2026-11-21.
- **Releases go on during the trip:** "Keep releasing" (2026-11-17, the user's pick through chief, against chief's recommended hold while they travel): every build goes out once green, as before.
- **Simple and robust first:** "I personally often prefer simplicity and robustness. I often try to achieve the maximum
  functionality and reliability with minimal working parts" (2026-10-15); "what I prefer is simple and robust solutions.
  Again that is #1 in our agent rules" (2026-11-12).
- **No deadline pressure from the user's own trip:** "again everything we have planned so far goes in there is enough time
  why do you have to mention the … trip?" (2026-10-19). Scope is never cut or reordered for the trip. 2026-11-16, the user's
  word (to chief): "so, let resume work for annai. you can switch its account. my trip is this friday so I want the current
  scope to be done and tested asap." It cuts no scope: the current scope is done and tested first (chief's order of work,
  2026-11-16: the release of main, then Koe's "can't be moved" and the lighter nearby query side by side, the old-booking
  round on the user's answer, one release, then the user's own checks in one list); what is planned "after the redesign"
  stays where it is; stage 8 before the trip, the user's pick "Before the trip" (2026-11-16), its build after their phone look of stages 4 and 7, released early enough to use the new shell a day before Friday (chief's order; no gate dropped for the date).
- **Test keys:** free ones first, paid calls few and short: "you can use any of them but prefer free ones for testing"
  (2026-10-22); "would like to reduce test cost lol" (2026-10-21). A key is never printed, written to a file or committed.
  2026-11-19 (in the main session's tab): "btw you can also use my step key, ( maybe through maiGo? ) and my local models if you want to
  test. gemini can be rate limiting"; and the OpenRouter test key for the streamed-voice probe ("Use the OpenRouter key (Rec.)", about $0.20).
- **The user's phone trace may be read to debug, and never leaked:** "you have my explicit permission to read my trace.
  just do not leak it out" (2026-11-10).
- **The user's annai backup is read only on their own word for that read, with one standing exception:** "Standing OK for
  counts-only" (the user's pick in chief's dialog, 2026-12-02; not the recommended option). The option as they saw it, the
  whole of the OK: annai may search the backup for key names and shapes, counts only, before a release that adds checked
  fields to a stored format: no values printed, nothing kept. Any other read still asks. Chief's reading (chief's, not the
  user's words): that one kind of read on that one occasion; the clone deleted once the count is done; chief can't grant any
  other read. What such a search counts stays in machine-only notes, never in a row here or a commit message.
- **No real user details in this public repo** (booking codes, places, names): a local check refuses a push that holds one,
  "Add the guard (Recommended)" (2026-11-01).
- **Questions RULES.md sends to the user go into "Waiting for the user" below, in full** (the question, the options with the recommendation first, what waits on it, any words of the user's it would drop); the chief session reads this file and answers (`~/.claude/CLAUDE.md`, "The chief session"): "agents shall ask you if they cannot decide first. And if you think I will 90% go with an option you are free to decide on that route"; "each session shall still make their own calls and reduce the amount they need to wake you up ... only inform when something urgent need to be dealt with" (2026-11-15). A chief's decision is recorded as chief's, never as the user's words.
- **Worktrees live inside the project and are cleaned after merge:** "maybe let's try to clean after them or keep them
  inside the annai project folder?" (2026-11-11).

Earlier orders of work, superseded or done (account moves, a planned pause and a pause lifted), word for word: docs/progress/order-of-work-history.md.

The order of work now (chief's message, Wed 2026-12-09 03:02 PST, with the user's words that night: "annai actually is not time bounded. we can work when there is space now."): the session works until a usage mark chief set (in the machine-only notes), then lands (committed, this file current, nothing running) and sends chief one line; the room above it is kept for other sessions' time-bound work. A fix to a phone report of the user's still comes first whenever one comes: say so in a line and chief finds the room. Each public push its own request to chief.

Chief, Wed 2026-12-16 00:15 PST (C876; chief's, not the user's words): the session stays on its account for the rest of that account's week, past the usual line, and is not moved with the other sessions (the user, 2026-12-09: annai "is not time bounded"); one agent at a time, its results written to a file as it goes and this file current before each step, so a stop at the account's limit loses nothing; when the account fills, land and wait for the next account chief names. Its undo words are in the machine-only notes.

Chief, Thu 2026-12-17 09:56 PST (chief's, not the user's words; it replaces "wait for Saturday"): go on now with the tap plan's check, then its build, on account d's last points (their points would otherwise expire at Saturday's reset; the user's words of 2026-12-09, "we can work when there is space now"); work so a stop at the account's limit loses nothing: each step committed, this file current, agents' results written as they go; if the session is moved to another account, go on there. The push request comes when the build is ready, as before.

The user lifted the hold of 2026-12-21 the same day. Chief's order with it: work goes on from the open rows, on the new model table; independent rows side by side where that works (builds, reviews, checks), starting nothing nobody asked for and skipping no gate; each step committed and this file current at each step. It replaces C876's one agent at a time.

Chief's order of work, Thu 2026-12-24 21:26 PST (chief's): as many agents side by side as the work allows; (1) what is in hand; (2) the rows that say "planned, after the redesign", whose wait is over: `.eml` files, sharing a trip to GitHub, more backup places, OAuth for MCP servers, the photo encoders: designs and their checks first, then the builds; (3) the Deferred entries, in builds; (4) docs/limitations.md read anew, entry by entry: what is no longer true goes, what ends with a simple change is built, what would reverse a pick of the user's becomes a question; (5) a security review of the whole tree, by parts. The user the same evening, asked in chief's dialog which of the three "not now" parts may start: they picked "The place's own language" and "On-device dictation"; both join after (2). On-device AI plugins stay as they are.

The same night, 23:56, the user (typed to chief): "we can slow down and use our usual mix of agents …". Then, 2026-12-25 00:01: "for the reviews and unfinished works, I think we should still finish them. on which model at which effort up to you guys". Chief with it: the wide order above is over; what has begun is finished at the usual pace, each finding verified before any fix. The main session's call: no new build starts beside it.

## Open

States: not started, planning, building, under review, merged, paused (on what).

### Timeline home (the interface redesign)

Spec: `docs/superpowers/specs/2026-11-04-timeline-home-design.md`. The user's pick on shipping (2026-11-05): "Release in
stages; tabs go last (Recommended)": each stage is reviewed and released when green, with the tabs still there; the
tabs go only after the user has said, on a phone, that the timeline is right. Every stage is released, and its last part, each trip card's own colour, with 87a589dd7 (Closed); no open row.

### The next version (from 2026-12-26)

**Released 5d3db064f** (2026-12-27, live by 09:06 PST, on chief's order of work C1624): every build that came out of the reading of 2026-12-24 and 2026-12-25, nine of them, and how long a stop lasted (docs/progress-closed.md). It went out with an hour as the longest wait after a lost backup, which the user then picked the same day ("One hour (Recommended)", U841). With the user's hands, any time: one try of a trip link on a real GitHub account.

### The version after it (from 2026-12-27)

**Released 3e99e64db** (2026-12-27, live by 15:27 PST, pushed on chief's C1652): all six rows (docs/progress-closed.md). What isn't built of the Deferred entries waits in docs/limitations.md; the next ones have rows below.

### The next builds after that (from 2026-12-27)

Chosen from the Deferred entries, two at most side by side, on branches.

**Released e0e22169c** (2026-12-27, live by 18:04 PST, pushed on chief's C1676): rows 7 and 8 (docs/progress-closed.md).

**Released d678db8df** (2026-12-28, live by 11:25 PST, pushed on chief's C1739): rows 9 to 14 and 16 (docs/progress-closed.md).

**Released 780b4f80c** (2026-12-28, live by 16:04 PST, pushed on chief's C1749): rows 15, 18, 19 and 20, and the first half of row 17 (docs/progress-closed.md).

**Released bd919650a** (2026-12-28, live by 20:44 PST, pushed on chief's C1765): rows 21 to 25 (docs/progress-closed.md).

**Released a2644f967** (2026-12-29, live by 00:02 PST, pushed on chief's C1775): the second half of row 17, and what a release needs to bring the reminder relay to a small server (part 4 of "Hosting on Cloudflare", below). Closed: docs/progress-closed.md.

**Released e1684805d** (2026-12-29, live by 03:24 PST, pushed on chief's C1786): row 26 (docs/progress-closed.md).

**Released 5bd3b045d** (2026-12-29, live by 15:53 PST, pushed on chief's C1822): rows 28 and 29 (docs/progress-closed.md).

**Released 1e44eadd5** (2026-12-31, live by 01:06 PST, pushed on chief's C1892): row 27 (docs/progress-closed.md).

**Released ccf7f2e22** (2026-12-31, live by 06:27 PST, pushed on chief's C1909): rows 30, 31 and 33 to 36 (docs/progress-closed.md).

**Released f2a3fb386** (2026-12-31, live by 09:23 PST, pushed on chief's C1939): rows 32 and 37 (docs/progress-closed.md).

**Released ec9a2e83a** (2027-01-01, live by 07:53 PST, pushed on chief's C2002): rows 38, 40, 41 and 45 (docs/progress-closed.md).

**Released b79a84d26** (2027-01-01, live by 10:06 PST, pushed on chief's C2015): rows 44 and 46 to 48 (docs/progress-closed.md).

**Released e570ba153** (2027-01-01, live by 17:51 PST, pushed on chief's C2041): row 39 (docs/progress-closed.md).

| Row | State | What it is |
|---|---|---|
| **52. A provider's own searches through OpenRouter are counted** | being built since 2027-01-02, beside row 42 | found in the count for row 42: OpenRouter names its search count otherwise than annai reads it, so annai takes what such a search read for her own text and may summarise a talk too early |
| **51. What she searches for after a page isn't opened** | its new words are being tried in test talks on two models since 2027-01-02 (chief's C2058) | where `fetch` doesn't open a page, her next step is a search for it; the sentence that tells her so is to say better how |
| **50. A typed line never turns the microphone on** | fixed (one line and a row, 2027-01-01), on row 49's branch, under review with it | an outside reader's finding on row 39, reproduced on the released code: a note of Kokoro's that Koe never passed on goes in again with their next typed line, opened the live session just ahead of it, and the microphone with it |
| **49. annai's own voice holds nothing up** | two halves. What she has ready while annai speaks: on a branch in a small form (annai-voice-next, 2027-01-01, designed by a fresh Opus 5.6 agent after two rounds of another), read by Opus 5.6 and Sonnet 5.6, one fix round, now read again; three points are with chief (Q-LE). A clip the phone pauses: held back until the user's check 6 in docs/progress/your-checks.md says what an iPhone does; its entry in docs/limitations.md says why | found beside row 39 (2027-01-01): a reminder or an answer of hers that waits behind annai's voice can end on a card, unsaid, and a question asked after a tap over annai's voice isn't heard where something waits; and a clip played whole has no way out if the phone pauses it and doesn't play it on |
| **43. With voice on, she hears that a write failed** | built on a branch with row 42 (say-again-next, 2027-01-01), being brought into its final form since 2027-01-02; counted in test talks: no turn ended on an unread error, and the booking was saved in 15 of 15 | found beside row 42 in test talks: she says "I've added your flight" beside a write that was refused; annai listens, hears nothing and ends her turn before she has read the error, so nothing is saved and nobody says so |
| **42. She says once that she couldn't find something** | a clearer sentence alone does it (counted in the night to 2027-01-02, 120 test talks on the small free model: one or two lines in 71 of 80 English ones, six in a row at most; before, 11 to 16 in 5 of 8); the rule built beside it, with its five exceptions, comes out again: it would have saved five lines. Final form being made (say-again-next, a Sonnet 5.6 agent), then read again | seen in test talks on the small free model: asked for something no search finds, she said so nine to fifteen times in a row in 5 of 8 talks, until annai stopped her |

### Found by the scope audit (2026-11-14)

Parts the user asked for or picked that were in no note: not done, and not dropped with the user's OK. Each was checked
against the code before its row was written. The ones with a question are listed under "Waiting for the user".

The "after the redesign" rows start in this order (chief's decision C127, 2026-11-19 08:31 PST, not the user's words; the main session's
recommendation, data safety and trip use first), each from its design or plan: (1) an automatic backup before a stored-format migration;
(2) places tools and the offline pack in the traveller's language; (3) the storage-full card's other ways to free space; (4) the
nickname; (5) streamed voice for other providers; then the rest as listed. (1) to (5) and the three designs after them (trip colours, the cost display, self-compaction) are released (9dab57ca0, 2026-11-19 23:58 PST). The small Deferred builds (the stopped-store write, the pack's kept history, a bare address ending in punctuation, an OpenRouter voice added by id) and both editions are released too (7337f58b9, 3a9263110, f7ec78878; 2026-11-20). Next, by chief's order of work (2026-11-20 09:28 PST): the fixes from the user's phone checks (from Saturday morning, 2026-11-21), then the edition-only guides row. Meanwhile, the main session's reading of "the rest as listed" with the trip first: the voice-language look (looked into 2026-11-20, its wording fixed; its question under "Waiting for the user"); then what the storage fix left for typed lines on a full phone (merged 66f75d6c3, Closed), whose Deferred rows (the quiet writes, a reminder owed as the page is left, the key blanking when the kept keys can't be read, the full-disk fake, the raw idle() sweep) come in the next version. Pushed and released 0259dfd3c (2026-11-21 00:21 PST, with the photo fix; Closed). Moved to account d by chief at about 17:20 PST 2026-11-21 (13% of its week at the move; reverberator, housekeepd and cas share it; no 5-hour window): work goes on normally, the user's phone reports first. Chief, 2026-11-22 03:48 PST: account d read 51% at 03:47 (about 3.5 points an hour); at d's 92% start no new agent except for a fix to what the user reports from the phone, and message chief one line (the other sessions stop at 85%, C179, until account c resets Mon 2026-11-23 07:00 PST). At 19:43 PST 2026-11-22 d read 90% after releasing 0b9c429cb: no new build starts before account c resets (Mon 2026-11-23 07:00 PST) or chief moves the session, since a build's reviews would cross d's 92% partway (chief, 19:42: C203 "may wait for Monday 07:00 when c is fresh"); a fix for something the user reports from the phone still starts at once. The next builds then, in order: C203 (four lines), the quiet writes, the refused tool result, the reminder's first seconds, the reading and transcription estimate (design check first), the remaining raw idle() waits, the forced summary over the request size (with U116's answer). Chief, Mon 2026-11-23 (message dated 07:10 PST, written here at 07:04 PST): account c reset at 07:00 and the session moves to it (no cap, no 5-hour window; C179's 92% mark ends with the move; d is kept for chief until Sat 15:00 PST); C203 may start on c, then the builds above in that order; a fix for something the user reports from the phone is still asked for a push at once, on either account. Chief, Wed 2026-11-25 (written at 13:33 PST): at "annai ready to move" (account c at 89%) the session moved to account a (28% of its week at the move, reset 03:00 PST that day, next Wed 2026-12-02 03:00 PST; no 5-hour window, no cap; it carries cas too): order of work this file's; at a's 90% send chief one line and go on; read with `.rate_limits["claude-a"]`.

| Part | State | Where it stands | The user's words or pick |
|---|---|---|---|
| **Share a trip by a link** (was: to a public GitHub repo) | designed 2026-12-24 and checked by a fresh agent; **released 569d7fff4** (2026-12-26): opening a link someone sent (import-link-next: its download shown, true words when it fails, no second copy; reviewed, one fix round), and making one (share-link-next, 2026-12-25, with a security review and one fix round: the plan, bookings, files and notes, no photos; always encrypted, kept as a secret gist, its key only in the link); its fix round read again, and what the readers found is mended. What a trip from someone else may do by itself, looked at from the top (2026-12-25): one tick when it is added takes the place of a rule that guessed it (sent-tick-next, after two fix rounds; Q-JA). Left: one try on a real GitHub account, with the user's hands | Spec §12.2 ("Later: Share to GitHub") | "Later, after the trip" (2026-10-17); the user, 2026-12-24 (U666): "A link without photos (Recommended)", in place of "public repos allowed with a warning" |
| **OpenAI Realtime run against the real service.** | its plugin page says it is untested (openai-realtime 0.6.1, released 78006090); the live run waits for a key | plugins-official/openai-realtime ships; test/live/openai-realtime.test.js needs a key and was never run. | "Mark it untested (Recommended)" (2026-11-14) |
| **Right-to-left languages.** | planned, after the redesign (C127's order, above) | Groundwork only; spec §14.3: "comes with the first such language". | agreed "last, when a reader is there" (2026-10-23) |
| **OpenAI's text-to-speech models shut down on 2027-01-06** (gpt-4o-mini-tts, tts-1, tts-1-hd; OpenAI's deprecations page, read by the streamed-voice design; the replacement it names is gpt-realtime-2.1-mini on the Realtime API): provider-openai's voice ability stops working then (its manifest note says so, :304). | looked 20:17 to 20:25 PST 2026-12-07 (a Sonnet xhigh agent, read-only, report .superpowers/briefs/openai-tts-end-look-report.md; the code claims checked by the main session): OpenAI's pages name no model on `/v1/audio/speech` past 2027-01-06 (all four ids it lists go then); the replacement it names, gpt-realtime-2.1-mini, is on the Realtime API only and isn't promised to read a text word for word; after the date annai's voice path moves on to the next voice (one failed request every 3 minutes while she talks, no card) and no new clips are made with it; "Use the recommended models" on OpenAI's page puts gpt-4o-mini-tts ahead of the phone's voice. U315 (the user, 2026-12-08, "Drop OpenAI's voice (Recommended)"): this row is the second build, the ability dropped on or right after 2027-01-06 with a note on the provider saying why (it works until then; a lessons entry with it, an ability is an API); built ahead on 2026-12-31 (openai-voice-end-next, 154a0cd72, an Opus 5.6 agent; five reads by Opus 5.6 and Sonnet 5.6, one fix round, its five browser files green; OpenAI's pages read again that day: the same date, no successor), merged and released on or right after 2027-01-06, not before, after row 37, which is out since f2a3fb386 (2026-12-31); that day: OpenAI's page read once more, main merged in, strings, catalog and stamp made anew; the first build, gpt-4o-mini-tts out of the recommended voices, is released (318223ff8) | Found 2026-11-19 by the streamed-voice design (stream-voice-design.md). | — |
| **Submitting plugins to the official catalog** (approval of third-party plugins). | planned, after the redesign (C127's order, above) | — | "if there is interest maybe … later" (2026-10-19) |
| **On-device AI plugins.** | planned, after the redesign (C127's order, above) | — | the user, 2026-10-15 ("not now") |
| **More backup places**: GitLab, Dropbox. | **GitLab released 569d7fff4** (2026-12-26; gitlab-next, 2026-12-25: whole files in the project's package registry; an Opus 5.6 builder, reviews by Opus 5.6 and Sonnet 5.6, one fix round); tried on a real GitLab 19.7 in a container (2026-12-25): it answers as annai expects, and a backup came back whole. **Dropbox: not now**, the user's answer of 2026-12-24 (U642); it stays planned, its design ready (it needs an app registered in the user's name). Google Drive, a plain git server and SFTP are left out (U643), three known limitations | Spec §12.4. | the spec; the user, 2026-12-24: "Not now"; "Yes, leave all three out (Recommended)" |

### From chief's audit and notes (2026-11-16)

Both rows are done (Closed, 2026-12-15); no open row.

### The user's reports from their phone on the trip (2026-11-21)

The user's words (in chief's tab, Sat 2026-11-21 about 17:16 PST): "tell annai that whenever Shiori speaks, the music is cut off and does not return on iOS. that is not really desirable. image also often does not work and live voice does not work consistently". Found from that day's trace (counts and shapes only), annai's code and WebKit's source; sent to chief for the user at about 17:25 PST. Fixes for these are asked for a push at once (chief, 2026-11-21). Every row of it is closed (the last with 41598ec54, 2026-12-24); what still comes up in the live voice has its own rows below.

### The user's asks from the trip (2026-11-29)

The user's words (in the main session's tab, 2026-11-29; obvious spellings corrected, nothing else changed):

1. "plan for a drive / route / trip before hand, pre generate and download what shiori will say on what waypoint where (also maybe at what time) before we are out in the wild with maybe spotty internet. (deterministic or planned mode maybe we wanna call this)"
2. "try to reduce request sizes as much as possible, one way is through this feature, another is optimizations against voice and image and smart self compress etc."
3. "for text, the koe-kokoro split sometimes produce rather redundant results. maybe we want to rethink this part."
4. "for the plan ahead, we are bring in some inspiration from the app shaka guide. which I mean we can plan the drive, have spots along the drive, have places for food or other stuff pre-planned ( also have plenty of alternative options ) also maybe have turn by turn navigations? this way, user can tune the drive before hand, preview it, and on the day, even completely without internet, can still navigate and enjoy their day? albeit without as much flexibility / able to adapt to changes of when shiori is around. I assume shiori on the drive on the day just for adaptability, make sure everything is still on track, and can work async ( in the background ) to the user as well."
5. "live mode shall be a special mode I think. from experiencing annai on an actual trip, live mode case really is more suited when planning around / in door / solo drive / when internet is good. so it can stay as is but from my actual trip, we used classic mode more as it is more reliable when internet is not that good... this combined with the later point 6 and plan ahead mode, maybe the classic mode shall be default, as we will play pre-generated audio clips / text when reaching places / points more often."
6. "with the plan mode/feature in mind, shiori should be more proactive. in the actual trip, I basically need to ask shiori for everything, just like interacting with a chatbot... which is nothing special... less of a guide but more like an assistant. example: have to ask where to eat, after she recommend places, have to ask for card, after drive to the place, have to ask for menu recommendations. after eating, have to say we are done and what's the next plan. while on the day, also have to ask what's along the way. when there is some time to burn, have to ask what should we do... I assume shiori shall be able to help in a more active way. including explaining history / culture to us, recommend places to eat / things to do / recommend what to do next etc. combined with the plan ahead mode, maybe we will have more stuff for shiori to work with."
7. "not sure why shiori bar is there in the settings menu ( also the trace menu etc ). shiori bottom bar shall only be visible in a trip?"
8. "backups sometimes do not work over spotty mobile network but that's fine. is it possible to work the git style backup into a sync feature? so two devices able to sync to each other? if this is too complicated we can drop this."
9. "ui may still need some work. the itinerary is ... -> details -> itinerary, which is bit too deep in the menu. combined with the plan-ahead, which I assume we will need a map in the app for that? let's think about how should we change the ui into. also ui interaction with shiori not very clear... maybe touching her always wake she up? and when she is working, the stop button next to the working will stop her?"
10. (a moment later) "yeah also about music... shaka have some music build in, not sure if we wanna do that. also not sure how well we can do when integrating with the system's media player.... let's explore possible music inclusion with plan ahead? what's your opinion?" The main session's opinion, given then (its reading, not measured): no music built in (licensing, curation, downloads, a part the goal doesn't need); work with the traveller's own player through the audio session (the music switch already mixes; the `transient` type may lower their music while she speaks and let it come back, unverified on an iPhone); plan ahead's clips sit over or under their music the same way. Into the groundwork's research. Corrected the same night by the inventory (plan-ahead-inventory.md, section 5; WebKit's source and bug 264473): on iOS `transient` is the same as `ambient` (mixes, never lowers another app's music, silenced by the silent switch); `playback` pauses their music and never hands it back; the one web sound found to lower it is the browser's own speech voice (one report, iOS 17, unchecked on the user's iOS). Also documented, not measured: Ambient may go silent with the phone locked or Maps in front, so with "Keep my music playing" on she may not be heard then: for the user's check 4as.

| Part | State | Where it stands | The user's words or pick |
|---|---|---|---|
| **Plan ahead, part 5's phone-voice option** (the user's pick "Text, then clips (Recommended)", whose option read: "One five-minute check on your phone: does the phone's own voice lower your music? If it does, an option to say pieces in that voice while the switch is on") | waits for the user's check 2 in docs/progress/your-checks.md (was 4bf; kept open by the user, 2026-12-21); kept as its own row so it isn't lost when part 5's clips close (the spec check, 2026-12-07); part 5's spec says what it changes if the check says yes | docs/superpowers/specs/2026-12-07-plan-ahead-5-clips-design.md, §4 | point 10; the pick of 2026-11-30 |

### Hosting on Cloudflare (the user's answers, 2026-12-21)

The user, 2026-10-17: once most things are ironed out; 2026-12-21, on Q-FM (typed to chief: "6.a 7.a"): "Move the site first, then the reminder relay and www before mid-February (recommended). …" and "Upload from this machine (recommended). A release stays one command, and what goes up is exactly what was tested. You create one Cloudflare token that can only edit Workers." They were told, too: a yes doesn't switch the site over; a preview at a separate address comes first, with a real update, on the iPhone too; **the final DNS switch waits for their separate OK** (given 2026-12-22, part 3). The design: .superpowers/briefs/cloudflare-pages-design.md (machine-only: hosts, steps, sources). Each step of the user's own goes to chief in one line when it is due, with the exact clicks. Since 2026-12-22 chief sets Cloudflare's settings for them (the user to chief: "can you help do the cloudflare configs / testings for me?"): the setting, the value and why go to chief. No host, address or zone detail in this file.

| Part | State | Where it stands | The user's words or pick |
|---|---|---|---|
| **4. The reminder relay and `www`**, before mid-February 2027 (the home certificate covers all three names and can't renew once the site has moved) | it goes to a small server the user rents already (their pick, 2026-12-28, U904: "On [their small server] (Recommended)"), not to Cloudflare: nothing more to pay, no daily limit for everyone, the same program as at home. Planned 2026-12-28 (an Opus 5.6 agent; the plan and its tried scripts are machine-only). **Released a2644f967** (2026-12-29; relay-host-next, an Opus 5.6 builder, three reviews by Opus 5.6 and Sonnet 5.6, two fix rounds; its copy tried for real against this machine): a release copies the relay there and restarts it, unless it is disabled there, and asks the relay's public address whether it answers; the check and its words come from what was built for Cloudflare that day (relay-ships-next, which isn't merged). How the move itself goes was looked at from the top (2026-12-29, a fresh Opus 5.6 agent, 22 cases tried), as three reviews kept finding faults in one part of its scripts, the way back: nothing is copied and nothing is stopped. The new relay has a key of its own, home's stays on for 30 days and sends what it still has, and only the address's DNS record changes, at a moment when nothing waits; the way back is that record. The server is set up and its relay runs since 2026-12-29 (chief, C1776 and C1787; the code came with the release e1684805d); a real Firefox on annai.guide got its test, a reminder at its time and none that was called off through it. Phones still use the one at home. Next: the user's test on their iPhone (their steps are in "Waiting for the user"), and the move, for which they have said yes once that test has passed (U906, 2026-12-28): the same address, no reminder lost, nothing for them to do on the day, and a way back; a phone says once more that notifications are on. `www` is a redirect at Cloudflare since 2026-12-31 (chief's C1893); home's parts go by mid-February. Before it: the first step is **released 569d7fff4** (2026-12-26, relay-next, 2026-12-25, an Opus 5.6 builder, a security review, one fix round): the same code for home and Cloudflare, no reminder lost at a restart, and a way back to an older release, which the release script now takes by itself. The move itself: after about a week of releases on Cloudflare (the site moved 2026-12-22) | annai's words stay as they are: nobody new sees anything. If that server is down, a reminder comes late, and after an hour not at all, as at home today (told to the user with the question) | "then the reminder relay and www before mid-February" |
| **5. Home's parts for annai retired** (but the trace sink), once no reminder waits there | not started: after part 4 (a reminder can wait up to 30 days there) | — | the design's last step |

### The next version: the Deferred entries, in builds

The current scope is released (b6db88d4), so the next version starts (RULES: a deferral is planned work, built in the next version).
Where it stands (2026-11-30 20:27 PST): plan ahead part 1 (e0cb4cbae) and recap-cut-next (3ebd28e96) are released (Closed); nothing is building or running; next, plan ahead part 2 (its row; the user's order, "Pieces first (Recommended)") when chief's order of work says; a fix to the user's phone reports still first; the docs commits after e0cb4cbae go with the next push. Before, at 07:10 PST: chief's C305 moved the session to account c (fresh at 07:00): plan ahead part 1 builds there (its row), recap-cut-next's design check beside it; a fix to the user's phone reports still first. At 03:41 PST: U161 and U160 released (3573a1dfd; Closed); the plan-ahead spec now (chief's C300: part 1 from the draft and the user's answers, then its spec check, on account d up to 92%; at 07:05 PST chief says where it builds). Before: released 3fd0c2c6f with live-tap-next (Closed); account d read 86% at 16:38, so from here only fixes to the user's phone reports (C270); recap-cut-next paused on its design check (its row), which waits for chief's word on d's reserve (chief, 16:40: looked at Monday soon after 07:00 PST); the user's trip asks wait for their design session (U166, the plan-ahead draft ready).
The entries are grouped into builds by the code they share; each build's entries are named in docs/limitations.md by their headings.

| Part | State | Where it stands | Entries |
|---|---|---|---|
| **A security review of the whole tree** (chief's order of 2026-12-24) | read in eight parts (Opus 5.6 at its highest effort, Grok beside it); what it found is built, reviewed and **released 569d7fff4** (2026-12-26); the smaller points it left are released too, the last with ccf7f2e22 (2026-12-31); one point of it is left | findings are kept off this public file until their fixes are released | chief's order of work of Thu 2026-12-24 |

### Standing

| Part | State | Where it stands |
|---|---|---|
| **Deferred work** | open | `docs/limitations.md`, every entry with "Kind: deferred". The ones planned for the next version are grouped in the section above; the rest (`item.says`) have their own rows. |

## Waiting for the user

One thing waits for them since 2026-12-29:

- **The test of the new reminder relay on their iPhone,** about two minutes, any time, on build 8210a54559f4 or later: the steps, with the address, are in the machine-only notes, and were given to them in the main session's tab. The move follows it without another question (U906).

No question of ours is open on their card (the last four answered on 2027-01-01). Answered by them on 2026-12-30: the shorter words of row 27 ("yes, commit the shorter card text and check it"). Answered on 2026-12-28: that the reminders move to the server they picked once a test notification from it has rung on their iPhone, without being asked again (Q-KG, asked anew; U906: "Yes, move them when the test has passed (Recommended)"; the steps of the test come to them when that server is ready), where the reminder relay runs (Q-KF, U904: "On [their small server] (Recommended)", the small server of theirs that is nearly idle), and what a Stop does with a second thing they said aloud (Q-KA, U895; row 17). How long a lost backup waits is answered (2026-12-27: "One hour (Recommended)", U841; as released). Q-JM to Q-JZ, Q-KB to Q-KE, Q-KH and Q-KI are decided (chief's C1607, C1608, C1613, C1636, C1641, C1658, C1659, C1669, C1706, C1707, C1722, C1723, C1724, C1744, C1745, C1750, C1751, C1752, C1766 and C1820). Q-JK and Q-JL are decided (chief's C1593 and C1594; docs/progress-answered.md). Beside it, one try of a trip link on their real GitHub account, any time (docs/progress/your-checks.md).

Three questions are with chief:

- **Q-LE, for chief: three points of row 49's fix** (annai-voice-next, 2027-01-01; a fresh Opus 5.6 agent looked at it from the top after two rounds, measured six forms on 72 cases, and this one takes two lines of code out). The rule: whoever speaks goes on, what is ready comes next, and after your tap you go first. Options: (a) **all three as they stand (recommended);** (b) part 1 the other way round; (c) the work stops, main stays as it is with an entry. What waits on it: the fix's release. No pick of the user's is changed: after a tap the card is theirs (U160, "A silent card at the tap"), and so are the 2 s ("Wait for you, briefly") and "Tap always talks".
  **1. After a tap, their question goes before a reminder, an urgent one too.** They tap while annai reads a piece, to ask something, and a reminder is waiting. Today, on the phone's speaker with the microphone on, she says the reminder at once and their question isn't heard at all (in 10 of 10 cases run). With the fix their question is heard and answered, and the reminder, "Leave in ten minutes" too, stands on a card and isn't said; where they say nothing, she says it 2 s after the tap. A passenger's words or the radio in those 2 s count as theirs, as the microphone can't tell: a tap that only skips the piece then leaves the reminder on its card too (measured on the phone's speaker; today she says it). The same where their tap stops Shiori's own voice and the reminder comes within those 2 s. An urgent one that comes while they are already speaking still cuts them off in mid-question and is said, as today: she then answers the half she heard. In a car or with headphones that is so today already. Why this way round: they have just touched the phone, so the card is before them. The other way round (b): an urgent one still goes first there, and the question is lost. Both, the answer first and then the reminder aloud, was weighed: three more special cases.
  **2. New entry:**

  > ### With Koe · Live, a reminder she has ready behind annai's voice shows on a silent card when the traveller goes on first
  > - **Kind:** known limitation.
  > - **What the traveller sees:** in a talk with the microphone on, "Leave soon", an urgent one too, or a note of Shiori's comes while annai says a piece; she says it at the piece's last word, or 2 s after a tap that stops the piece. If they tap and speak, or the microphone takes another sound for speech (a passenger, the radio), or they type a line, before she has begun, it shows on a silent card and isn't said. The same where the reminder comes within 2 s after a tap that stops her own voice, where a tap comes in the second or two in which she is making that line, where they speak just as she begins with headphones or in a car (on the phone's speaker it is their first words that aren't heard: "On the phone's speaker, a word begun just before her voice is talked over"), and where annai's next piece comes while she is saying it. In a typed talk, with no microphone, she says it after answering them.
  > - **Why:** their tap, their words and a piece cut a line of hers wherever it comes (a tap's silent card is the user's pick, U160, 2026-11-30). Having it wait outside the session instead was built and measured (2027-01-01): she then says it after their turn, but about 3 s after the piece where nobody speaks, and new gaps between the two voices came with it.
  > - **Revisit when:** a traveller misses a reminder this way.
  > - **Approved:** (chief)

  **3. One sentence in "With Koe · Live, a live session that is busy when annai says a piece is not told of it"** (chief's C350, reworded by C1399): in place of "The same when her answer is waiting to sound and a note of Kokoro's waits too: the cut lets the note go in first, and the piece's told text is then not sent.": "The same when an answer of hers, or what she says of a reminder or a note, is ready and waits for annai's voice: she says it after the piece, and is not told of the piece." Today the piece cuts that answer, which is never said, and she is told.

- **Q-LF, for chief: the limitation text of row 39** (released e570ba153). Nothing waits on it; no words or picks of the user's are touched. Counted in the night to 2027-01-02 in test talks: of 27 lines that asked for something, sent just before her goodbye, Kokoro answered all 27; to "Thanks, you too!" he said nothing, 4 of 4. Options: (a) **as it stands (recommended);** (b) one thing of it is built away: after a good night, the session his answer opens turns no microphone on. It listens for 8 s now, as for any note of his that comes with no talk open (and as before row 39).

  > ### With Koe · Live, a line sent just before her goodbye is answered late, by Kokoro
  > - **Kind:** known limitation.
  > - **What the traveller sees:** they type "Good night", then one more line or a tap on a card's button before her goodbye has reached the phone (longest on a weak signal), or in the instant it is being written down: she says good night and the live voice closes. Kokoro nearly always answers that line (27 of 27 in test talks, 2027-01-02), 3 to 15 s later, in a live session opened for it, whose microphone then listens for 8 s, as for any note of his. If he takes the line as answered, nothing says so, and they send it again. Words they say aloud in that moment reach him only if they had been written down by the close; else they are lost. A line sent while her goodbye sounds she answers herself; the phone then stays in its recording mode until that session closes, 30 s of quiet later by default, so a car's radio, or music they start again by hand, may come back only then (by reading, not tried on a phone).
  > - **Why:** no provider says which line a reply answers. Two rounds of guessing it at her goodbye each left a microphone on after "Stop listening".
  > - **Revisit when:** a traveller reports it, or a provider marks which input a reply answers.
  > - **Approved:** (chief)

- **Q-LG, for chief: two texts of rows 42 and 43** (say-again-next, in its final form, under review). What waits on it: their release. Options: (a) **both as they stand (recommended);** (b) part 1 only after a line of hers ("I've added your flight"), while a question of hers, with its buttons, is let go as the pick says: one more condition in the code; (c) part 1 the other way: such a turn is let go as ever, and what failed to save stays unsaid until they next write.
  **1. Half a sentence in "A turn stops when another conversation is tapped", which narrows a pick of the user's** (2026-11-10, "Nothing; I just answer (Recommended)": a turn that waits on them is let go when they open another conversation, with nothing said on return). She says "I've added your flight", or asks "Which day?", or waits for them, and a write in the same reply had failed, which she hasn't read yet; if they open another trip then, the turn is paused now and taken up when they come back, with voice on or off, so that she reads the error and mends it. Let go, as today, nothing was saved and nobody says so until they write there again. What they notice: "She picks it up when you come back", and on return she goes on by herself; a question she had asked then counts as cut off, and she may ask it again. After "… whatever her reply holds after it": "(but a line, a question or a wait of hers after a call that failed in the same reply, the error still unread: that turn is paused and taken up, as one she was still working on; one that waits on annai's card is let go all the same)". A turn that annai started itself (a reminder, an arrival) is let go as ever, also by the pick of that day.
  **2. New entry:**

  > ### On a small model Shiori may say more than once that she found nothing
  > - **Kind:** known limitation.
  > - **What the traveller sees:** with voice off, asked for something that no search finds, she says so once or twice, in about one talk in eleven three to six times in other words; and in about one in six she ends with "let me check once more" and doesn't. Counted in 80 test talks on the small free model (2027-01-02); before, she said it 11 to 16 times in a row in 5 of 8. In Japanese and Chinese it was once in 38 of 40.
  > - **Why:** a clearer sentence to her does nearly all of it. A rule that ends her turn at the third such line was built with five exceptions and taken out again: it would have saved five lines in 120 talks.
  > - **Revisit when:** a traveller is annoyed by it, or another model does it more often.
  > - **Approved:** (chief)

- **Decided and answered questions** (chief's decisions and the user's answers, each with what was written and its undo words), withdrawn ones, and notes told to the user: `docs/progress-answered.md`, newest first, moved there word for word on 2026-12-19 (the user, 2026-12-19: "cleanup / archive their progress file so they don't explode their context"). Open work any of them left has its own row above.

- **Your checks** (five lines, any time): docs/progress/your-checks.md. The user, 2026-12-21: "Close the old ones (Recommended)": what has been live for a week or more without a complaint counts as fine; what stays is whether the phone's own voice lowers the music, and what the last week's releases added, at most ten lines. The older ones: docs/progress/your-checks-closed.md.

## Closed

Closed rows, one line each, newest first: `docs/progress-closed.md` (moved there 2026-12-19, as the user's words above ask; new closed lines go at its top).

# Plan ahead, part 5: her voice made ahead

A builder's guide to part 5: a spoken clip of each prepared piece, in Koe's voice, made ahead and kept on the phone, and said from there.
Places in the examples are made up. Written 2026-12-07 from the code at main 659e5eb80; revised the same day from its spec check (the main
session's calls in docs/progress/plan-ahead.md, "Part 5"; chief's questions Q-CN 1 to 7 in docs/progress.md, written here in their
recommended forms, each answered so on 2026-12-07: Q-CN 1 to 3 by the user's picks U298 to U300, Q-CN 4 to 7 by chief's decisions C561 to
C564, and Q-CQ by chief's C566; each place names its answer), the code read again at main 341fad12d. **Part 5
builds on watch-mem-next, merged since:** its run holds the screen through that branch's `during` (src/ui/wake-lock.js:81, §2.1).

A file:line reference is a fact read in the code for this spec ("checked"); **(my reading)** marks an inference; a platform fact is
**(documented: the page)** or **(guess)**. "Part 1" is docs/superpowers/specs/2026-11-30-plan-ahead-design.md, "part 3" and "part 4" the
specs of 2026-12-01 and 2026-12-06, "the draft" and "the inventory" the design notes of 2026-11-29 the user answered (kept on the build
machine, not in the repo). Facts from the user's own voice setup are cited only as "measured on the user's setup (machine-only notes)".

## As built (2026-12-07: the build, its final review, fix rounds 1 and 2, and the run's rebuild)

Where the sections below differ from this note, this note holds. The code is at the head of branch plan-ahead-5-next.

- **Clips keep no log entry, and their making is traced in the system's log** (fix round 1: the review's d-spec 4, s-pack F1; fix round 2: the
  re-review's B1): the run writes a clip and deletes the unwanted ones at the store's level (`keepClip`, `dropClips` in
  src/core/voice/ahead.js: the file entry and its content, freed when nothing else names it), with no `file.write`, `file.delete` or `forget`
  entry and no touch of the trip's record; and `Voice.makeAhead` traces each making request where every speech-out request is (`Voice.scope`,
  the system's log), not in the trip (a conversation's transcriptions are traced in its own scope). So a clip run never makes a trip read "changed
  since its backup" (backupState, changedSince) and no automatic Backup follows one. Spending still counts the making requests (it sums every
  log), while the trip's own Trace and its spending line on the trip's page no longer list them (§2.3's reason for the trip's trace was this
  spec's, not the user's). The archive leaves out only the files under `AHEAD_DIR` (no history filter, the seq its last history entry's as
  before), and the run's end has no `forget`. The other route, the two readers skipping clip entries, needed a path filter in both (each then
  reads past every clip entry, where today it reads one), a mark on the clean-up's `forget` entry, and kept the archive's filter and whole-log
  seq. Cost of this one: clip writes don't pass the workspace's change listeners (nothing listens for them) or its path lock (only the run
  writes the folder, one clip at a time). §2.1 step 5, §2.3's making, §2.4 and the table there read as built below.
- **The key** holds the address the voice's calls go to (its ability's, else its provider's) and both Extra request fields, the ability's
  and the model's, as the config gives them, beside its model id, provider model id and sound; its keys are sorted at every depth inside
  `aheadKey`, so a settings save that reorders them names the same clip (fix round 1: Fable B1, s-ahead 5). `AHEAD_FORMAT` stays 1 (no clip
  outside the branch).
- **The run, rebuilt** (after fix round 2's re-review, RULES' step back: a design check found the root of every round's findings in the run's
  own rules: it kept or worked out its own answer where another part had one, the plan watches' window, or carried an answer past the moment
  it was true, a wanted set across plan reads, a second reading of the voice list, three ways to sort an error). Each turn reads the plan and
  the first voice again; with no first voice the run ends, making none and deleting none; two classes of failure; a plan read that fails ends
  the run. A run deletes clips in two turns only, each what that turn's own reading doesn't name (no wanted set kept across turns, no clean-up
  at the run's end): the turn that finds no piece left to make (each wanted piece kept, skipped or passed over), unless a piece still wanted that was
  passed over in this run is still missing, and the turn whose clip's write a full phone refuses, which then ends the run; neither once the run is stopped or
  the first voice has changed since that reading, read again just before (the rebuild's fix round: the review's B1 and two slices' edges). A
  removed trip's clips go with it. `Voice.phoneFirst` is gone. The bullets below read as rebuilt.
- **The first voice** (fix round 2, the re-review's B2) is Speech out's first entry as the config has it, rests ignored (this spec's §2.3 first
  read the first that can speak): a provider's voice there that can speak now is the voice clips are made in and looked up for. With no such
  voice first (the phone's own, none, or a provider's that can't speak now: its ability off, or its type not running: its plugin held on a page
  no worker took, failed, or switched off), a run makes none and deletes none, and the kept clips don't play meanwhile; they stay until a
  provider's voice is first again: their own, when they are the ones wanted and play with no request, or another, whose run deletes them once it
  has kept its own, or had them refused; or until the trip is removed (the rebuild, chief's C566: the build kept them too, the builder's
  deviation 5, and fix round 1 had the phone's own voice first delete them all, for a WAV voice's hundreds of MB; the panel's voice line is
  hidden meanwhile). The voice after it is never used in its place, so its clips can't replace the first one's. A first voice that drops during a
  run deletes nothing, and the next whole run removes a stray. One that changes during a run: the run goes on in the new voice, whose turn with
  no piece left to make deletes the old voice's clips, as any change of voice does, but not while a piece still wanted that was passed over in this run
  is still missing (the old voice's stay until the new one's are all kept or refused), and not when the first voice's re-read just before the delete
  sees the change.
- **Failures** (fix round 1, reversing Call 3 below; the rebuild): two classes. The provider refused this piece (`bad-request`, or `context`:
  too long): skipped until its words or voice change, a record of the roles, a model or a provider under `/llm/` changes (a refusal may have
  been the voice's address or a field; not the photo uploads' or the kept turns' lists, written as annai goes), or annai restarts. Anything
  else (a time-out, a server error or an empty reply (`server`, the empty one makeAhead's own), a server busy, a limit, the account, the key,
  a model or an address that isn't there (`not-found`: a 404 from the provider, or annai's own record of the model gone, service.js:194), an address that doesn't answer annai or answers with a redirect
  (`unreachable`, `redirect`; an address that is none, or a request built for another, is `bad-request`, so skipped), the link, a plugin's own error): the piece is passed over for that run
  only, never longer (the limit is an estimate, and a voice may fail on one text, so one piece can't hold back the rest at every look); a
  second making request in a row so passed over ends the run, skipping nothing, and an answer between them (a clip, or the provider refusing the piece) breaks
  the row. So a voice that is down costs two requests a look, where fix round 2's
  run spent two only for a time-out, a server error or an empty reply and one for the rest (a server busy, the link, a limit, the account, the
  key), and a `rate` answer gets a second request (the design check's Call 3). A plugin's own error also counts toward that plugin's
  switch-off, as on any call of it (§2.1). A plan read that fails or a refused clean-up ends the run with nothing deleted (a failed plan read
  used to read as no piece, and its clip was deleted); a clip's write refused for room (a full phone) first deletes what that turn's reading
  doesn't name, then ends the run, quietly (the rebuild's fix round: else the clips no piece names held the room while any piece was
  missing); a run ended so asks for no look of its own.
- **Which pieces, and their order** (the rebuild): the plan watches' own. `planOf(ws, trip, tz)` in src/core/live/plan-watches.js, live mode's
  reading of a trip's plan with its bookings and zone, moved out of live.js and shared, gives the watches; each one marked prepared is a piece,
  with its words, its time, its zone and its window. The pieces whose window is still open come first, soonest first, then those whose window
  closed today (fix round 1, s-ahead 2: such a piece is said again only by Say it); one whose window has closed and whose time is before
  today in its zone isn't wanted. A window closes as the watch's does (`windowCloses`): an arrival's or a spot's at the item's end, a stay's
  check-in with a place at its booking's check-out, else 3 hours after its start; a time's 3 hours after it (fix round 2, B3: a stop the
  traveller is late for keeps its place; a stay with no place has a time's piece). So a stay's check-in with a place stays wanted, among the
  pieces still to come by its time, until its check-out, past midnight too, and the panel's "from today on" counts it meanwhile (the design
  check's Call 6); before, it sorted last 3 hours after check-in and was dropped at midnight, its clip deleted.
- **An empty reply** is never a clip. **`stop()`** also stops the look to come, and one a look during the run asked for.
- **The builder's deviations** that stand: the making takes the voice it makes the clip in, `makeAhead(text, { voice, signal })` (fix round 2
  dropped its `scope`); the screen is held from the run's first clip, not for a run with nothing to make; the run waits for `voice.llm.ready`
  before its gate (before then a provider's first voice can't speak yet, and the run would end with nothing made and no look to come once it
  can), and since 2026-12-22 the lookup waits for it too, and for the silent clip of a tap that unlocks sound, 3 s at most (`#ahead`); the lookup returns the text too (one sentence); `wantedAhead` takes the device's zone (`planOf`'s, as Live's); Remove waits only for a
  run of that trip; ahead.js was added to sw.js's list by hand; and deviation 7, an import cycle (ahead.js → pack/keeper.js → pack/download.js
  → ahead.js; nothing runs at load). Deviations 8 to 10 are the tests' (the `extraMs` test in llm-speech.test.js; the e2e on named mobile data,
  and annai's own server stopped for the cut; pack.spec.js fast-forwarding the keeper's hour). Deviation 5, the kept clips staying while the
  phone's own voice is first, was reversed in fix round 1 and stands again since the rebuild (chief's C566, "The first voice" above).
- **The making time limit** stays the voice's wait plus a second per second of estimated speech, to the answer's headers and again from them
  to its last byte (§2.3): the real check (OpenRouter's free voice,
  2026-12-07; its report is kept on the build machine, not in the repo) ended all 28 making requests, whole, under half of one such
  limit, Japanese pieces included.
- **Size:** that voice sends MP3 at 128 kbit/s, 16 KB a second of speech, so a day of 10 to 20 pieces is about 3.2 to 12.8 MB (measured: 3.9 to
  7.8 MB English, 6.1 to 12.1 MB Japanese), not 1.6 MB at the low end (§6).
- **The panel's line** reads "Shiori's voice for what she says at each stop from today on: {0} of {1} kept on this phone, for when there's no
  connection." (key 10w31nx; its ja, zh-Hans and zh-Hant lines in l10n/); the files tool's refusal says the folder "holds the
  offline pack and the voice clips annai keeps for prepared pieces" (§2.4).
- **Draft 7's "open with a connection"** reads, as built: open with Wi-Fi on Android, any connection where the browser names none, and a
  provider's voice first; with the phone's own voice first the kept clips stay, unplayed, until a provider's voice is first again or the
  trip is removed (chief's C566: Draft 7 widened by that clause).
- **Calls to confirm 3, 5, 7 and 10** below say, each in its own line, what was built in their place.

## The goal, in the user's words (2026-11-29, from the trip; obvious spellings corrected)

1. "plan for a drive / route / trip before hand, pre generate and download what shiori will say on what waypoint where (also maybe at what
   time) before we are out in the wild with maybe spotty internet. (deterministic or planned mode maybe we wanna call this)"
4. "… this way, user can tune the drive before hand, preview it, and on the day, even completely without internet, can still navigate and
   enjoy their day? …"
5. "… from my actual trip, we used classic mode more as it is more reliable when internet is not that good... this combined with the later
   point 6 and plan ahead mode, maybe the classic mode shall be default, as we will play pre-generated audio clips / text when reaching places
   / points more often."
10. "yeah also about music... shaka have some music build in, not sure if we wanna do that. also not sure how well we can do when integrating
   with the system's media player.... let's explore possible music inclusion with plan ahead? what's your opinion?"

2026-11-21: "whenever Shiori speaks, the music is cut off and does not return on iOS. that is not really desirable."
Standing (2026-11-12): "what I prefer is simple and robust solutions. Again that is #1 in our agent rules. DO NOT miss that. Clever design
sometimes also means accept known limitations early in design phase to avoid scope creeps and bring in more vectors". 2026-10-19: "we are an
agent on the go possibly with spotty internet." 2026-10-21: "would like to reduce test cost lol"; 2026-10-22: "prefer free ones for testing".

## What is agreed

The user's design answers of 2026-11-30 (docs/progress.md, Q-BD): "Pieces on plan items (Recommended)", no mode; limit (a) "pieces, GPS and
her voice only with annai in front, passed pieces waiting in the list"; voice and music: **"Text, then clips (Recommended)"**, no music built
in. The option as they saw it (the draft, question 3 (a)): "Text first, then clips in Koe's voice made ahead. No music built in; your own
music plays on as the music switch does today. One five-minute check on your phone: does the phone's own voice lower your music? If it does,
an option to say pieces in that voice while the switch is on (recommended)." The draft's item 5, which they read with it: "This part keeps a
spoken clip per piece, made on Wi-Fi: a saved copy of how the text sounds, nothing more. No clip, or the text changed since: today's path."
Part 1 left room: a piece is said through one call (`Agent.remind` → `voice.say`), and a clip is derived content kept beside its source,
named by the hash of the words and the voice (docs/lessons.md, 2026-10-28), so the plan item needs no clip field. Parts 1 to 4 are
released.

## In short

- **A clip is the whole text annai says for one plan item's piece** (the agreed "a spoken clip per piece"), in the first voice of Settings →
  Models → Speech out when that is a provider's voice. Nothing is made while the phone's own voice is first, as it is on a fresh install,
  and nothing kept is deleted then (as built, chief's C566).
- **It is a file in the trip, `/offline/voice/<key>`,** where the key is a SHA-256 of the words, the voice and its settings. The file is the
  whole record: present means kept. No manifest, no field on the plan item, no job record.
- **A run of its own makes them** (`VoiceAhead`, src/core/voice/ahead.js), looking on the events the offline pack's keeper already answers
  (a plan change, the trip opened, annai back on screen, the connection changing) and on a change to Speech out. With annai on screen and the
  trip's conversation open, on Wi-Fi or a connection the phone doesn't name (every iPhone; Q-CN 1: the user's U298, which lets the pack's own
  runs go there too), it makes the clips the trip's pieces from today on lack, one at a time, soonest first, and once no piece is left to make in
  the run deletes the ones no piece names. It holds the screen on while it runs, as her work does.
- **Playback changes in one place:** the utterance `Voice.say` begins plays the kept clip of its whole text first, from the phone, with no
  request; with none, or if it won't play, today's path at once. Every path that says a piece passes there (arriving, a spot's circle, a time,
  Live open, Say it). The kept clip of the first voice plays even while that voice rests after a hang.
- **Not in a backup, an export or a shared trip:** the archive leaves the folder out (one place); clips have no log entries, so no history.
- **No clips for item-end lines, reminders or other places' pieces** (Q-CN 3: the user's U300; Q-CN 4: chief's C561). **Say it** says what annai says there (a
  stop's piece, then its notes) and plays the kept clip. The phone-voice option waits for the user's check 4bf, in its own row.
- **What the traveller sees:** one line in the trip's Offline pack panel, "Shiori's voice for what she says at each stop from today on: 12 of
  14 kept on this phone, for when there's no connection."; otherwise only that pieces are said in her voice with no connection.
- **Size and spend:** a day of 10 to 20 pieces is about 3.2 to 13 MB as MP3 at 128 kbit/s, 10 to 70 MB for a voice that sends only uncompressed audio
  (arithmetic, §6; Q-CN 2: the user's U299). The making requests are traced and counted in Spending as today's voice calls are; the run doesn't read
  Spend per day or stop at it, and a priced voice's making requests count in the day's spend Shiori's turns read, as the same piece said
  online would. Each piece's text goes to the voice's provider when it is made, ahead of the day, not only when it is said.
- **The 10 s wait on a dead link** (C526) is gone for a piece whose voice is kept; the entry's words narrow (§7).

---

## 1. What the traveller sees

The evening before, at the inn, they tap Prepare this day for Fri, Apr 2. While Shiori writes the spots and pieces (Kestrel Bridge, Gull
Point, lunch at Cliffside Diner), annai, a couple of seconds after each piece is written, asks Koe's voice for it and keeps the clip. When she
says "Tomorrow is prepared", the trip's Offline pack panel reads "Shiori's voice for what she says at each stop from today on: 14 of 14 kept on
this phone, for when there's no connection." Nothing asks them anything.

On the day, in the hills with no signal, annai says Kestrel Bridge's piece a kilometre before it in Koe's voice, as it would online, at once:
no request, no 10-second wait, no change to the phone's own voice. At Cliffside Diner, full, they swap in Harbour Grill (part 3): its piece
wasn't kept ahead (Q-CN 4: chief's C561), so with no signal it is said in the phone's own voice; the next run with a connection keeps it.

In the afternoon, with a connection, Shiori patches Gull Point's piece (a road closed). The old clip no longer matches the words, so until the
new one is kept (a few seconds later, with a connection) Gull Point's piece goes the way it goes today; the old clip is deleted at the run's
end.

Before leaving, in an item's details, Say it plays the kept clip: what annai will say there (a stop's piece, then its notes), in the voice it
will say it in, in airplane mode too.

---

## 2. The design

### 2.1 What makes clips, and when

**A run of its own, looking on the events the pack's keeper already answers.** Weighed by RULES #1 and #2 against: the pack's download
(its plan key holds only parts and names, pack/plan.js:154, so a rewritten piece starts no run, and clips would teach its key, estimate,
failure, stop and hourly-rest rules a second kind of part, keeper.js:110-119, 268); the end of Prepare this day's turn (misses a typed
"prepare tomorrow", her patches and Change it: a second trigger for one job); a cache of the network voice by sentence, warmed ahead (five
times the requests, §2.2, and a rule for when a line's entry goes, where a piece's clip goes with its piece).

**Not a step in the keeper's `#auto`** (both checks): its guard returns on a running download, a connection annai's own downloads don't take
(`onItsOwn`) and a hidden page (keeper.js:266), and on a trip with no pack (:268); a step before the guard would share the pack's one timer,
whose earliest look stands and is then put off to the quiet minute or the hour (:252-261, 275-279), for nothing. **Nor poked through the keeper:** that adds an option and
three calls to `PackKeeper`; its own two listeners, and main.js's three existing listeners calling one more function, leave `PackKeeper`
unchanged by clips (it changes only for Q-CN 1, §2.6).

**When it looks.** `VoiceAhead` (made in main.js beside `PackKeeper`, main.js:212) listens itself to:

- `ws.onChange`: a plan file or `/trip.json` of the open conversation (the keeper's own test, keeper.js:233-235: a piece written, patched or
  removed, or the trip's zones), and a model record (a path under `/llm/` in `SYS_SETTINGS`, where `readConfig` reads Speech out, config.js:320-330:
  the first voice or its settings may have changed; as built, the roles, a model or a provider, as halves.js reads them, not the photo
  uploads' or kept turns' lists). Its own writes under `/offline/voice/` are neither.
- `agent.on('open')`: another trip, or none (Remove trip opens none first, trip.js:205-207): a run for the old one is aborted, and a look comes.
- main.js's `online`, connection `change` and `visibilitychange` listeners (main.js:217-219) call `ahead.look()` beside `pack.poke()`.

Each look comes in **2 s** through one timer, the earliest standing, as the keeper's look after a poke (`POKE_MS`, keeper.js:30): a patch
of several plan files, or a Settings change of several records, settles into one look (my reading). A look while a run goes marks it to look
once more at its end, unless the run ended on a failure: a look that lands while the run reads nothing (waiting for the voices' plugins to
start, or ending as another trip opens), or a piece written after the run's last plan read, isn't left for the next event (Opus 3.6; as
rebuilt, the run reads the plan again before each clip, so a piece written earlier in the run is found by the run itself).

**The gate**, at the look and again before each clip:

- the open conversation (`agent.target`) is a trip, and annai is on screen (`visible()`);
- the connection is one annai's own downloads go on by themselves: Wi-Fi, **or one the phone doesn't name** (`unknown`: every iPhone, a
  desktop Safari), never `cellular` or `offline` (**Q-CN 1: the user's U298**; one helper for the pack and the clips, §2.6: "made on Wi-Fi"
  would never run on the user's phone). Q-CN 1 (c), not taken: Wi-Fi only, and a tap on the pack's Download or Update also calling
  `ahead.look()`;
- Speech out's first voice is a provider's (§2.3).

A pack download doesn't hold it back (different hosts); the pack's Download, Stop and hour of rest stay exactly as they are.

**One run** (`#run(scope, signal)`) is passed through `hold(job)`, which main.js gives as the keep-awake's `during` (from watch-mem-next, merged (d4b8e10b1);
src/ui/wake-lock.js:81: it holds the screen on while the job runs and lets it go however the job ends; the recap screen uses it,
src/ui/screens/recap.js:49). So a run still going after her turn doesn't stop at auto-lock: making her voice for the day is work she does for
them (U281, "As built": held while Shiori works on anything). With "Keep the screen on while GPS is on or Shiori is working" off, nothing is
held, as for her turns.

1. Read the first voice; none (the phone's own first, none, or one that can't speak now): the run ends, making none and deleting none (as
   rebuilt). Read what is wanted (§2.2; as rebuilt, from the plan's watches): the trip's pieces from today on, each as its text and its
   file's path under the first voice.
2. Take the first wanted path with no file (`ws.list(scope, AHEAD_DIR)`) that isn't skipped or passed over in this run (below); none left:
   go to 5.
3. Check the gate. Make the clip (`Voice.makeAhead`, §2.3) with the run's signal, and write it (`ws.write(scope, path, clip.data, { author:
   'system', type: clip.mediaType })`; as built, `keepClip`, with no log entry: "As built"); tell the listeners (`onChange`), so an open panel
   draws its count again. A write refused for room (a full phone): step 5's delete, from this turn's reading, with its stop and voice checks
   but not held by a piece passed over (room comes first), then the run ends on that failure (below).
4. Back to 1: the plan is read again before each clip, so a piece written or patched during the run is found without a list kept in memory
   (a few plan files and one SHA-256 per piece: cheap, my reading).
5. **Nothing left to make in this run** (each wanted piece kept, skipped or passed over; as rebuilt: in the turn that finds so, never at the
   run's end however it ended), **unless a piece still wanted that was passed over in this run is still missing** (the rebuild's fix round: an old voice's clips
   stay until the new voice's are all kept or refused; a skipped piece holds nothing), **and only when the folder holds a file that turn's reading
   doesn't name** (Opus 3.4: a run with nothing to do touches nothing): the first voice is read again and the stop signal checked, and a stop,
   or a first voice that is none or names other keys, deletes nothing (the rebuild's fix round: a change landing during the turn's reads);
   else `dropClips(store, scope, wanted)`, which deletes the unwanted files in one transaction with no log entry and frees the content nothing
   else names (the clips have no history to forget: "As built"), and the run ends. This and a full phone's refused write (step 3) are the only
   places a run deletes clips (a removed trip's go with it, §2.4): a run that ends on the gate, a stop, any other failure or no first voice
   deletes nothing, so with the phone's own voice first the kept clips stay (chief's C566), and a voice dropping during a run deletes no other
   voice's; one that changes during a run goes on in the new voice, whose turn with nothing left to make deletes the old one's. A refused
   delete (a full disk that refuses deletes too, as WebKit's did in the builder's probe: a Linux WebKit, not yet on a phone,
   src/ui/storage-full.js:11-13; a refused write or delete is `StorageFullError`, types.js:60-61) ends the run on a failure, the clips staying; only once there is room
   again does a later run that comes to this turn delete them. Then, if a look came during the run and the run didn't end on a failure, one more
   look.

**Failures** (Opus 3.2: one piece must neither block the rest nor spend a request at every look):

- **The piece's own:** the provider refused its text (`bad-request`, or `context`: too long; after the voice's own retries inside the call,
  §2.3). It is skipped (a `Set` of paths in memory) until its text or voice changes, which is a new path, a record of the roles, a model or a
  provider under `/llm/` changes (the refusal may have been the voice's address or a field, which a fix in Speech out mends; the photo uploads'
  and kept turns' lists there change as annai goes, and don't count), or annai restarts; the run goes on.
- **Anything else** (as rebuilt; before the rebuild the run ended at once on all but a time-out, a server error and an empty reply): a
  time-out of the making request (its own limit, §2.3), a server error or an empty reply (`server`), the link (`network`, `unreachable`), the
  provider's limits or account (`rate`, `credit`, `overloaded`), the key or the model's type (`auth`, `type-missing`;
  contract.js:79-80), a model or an address that isn't there (`not-found`: a 404 from the provider, or annai's own record of the model gone, service.js:194), an address that answers with a redirect (`redirect`; the
  address check's `blocked` never comes from a making request), a plugin's own error: the piece is passed over for the rest of that run only, which
  goes on; the next look asks it again (the limit is an estimate, a link that stalls once must not leave a stop unkept until a restart, and a
  voice failing on one text must not hold back the rest at every look). A second making request in a row so passed over ends the run and
  skips nothing (the link's, a dead spot with the connection still up, C526's case; or the voice's, a server down, a limit reached, a key
  refused); an answer between them, a clip or a refusal, breaks the row. What was kept stays; the run rests no voice (the making call benches
  none) and retries nothing; the next look tries again. Looks come from events, never from a timer of the run's own, so a failing voice costs
  two requests per look, not a loop (a unit test pins that a failed run schedules nothing). But a plugin's own error (an unknown throw from the
  voice's code) also counts toward that plugin's switch-off, as on any call of it (call.js:659, registry.js:111, :328: three in a row with no
  call of it returning between switch the plugin off, with its card): its voice then can't speak, so no clip is made, and none deleted,
  until it is on again, and its live speaking stops too.
- **A plan read that fails** ends the run with nothing deleted (as rebuilt: a failed read used to read as no piece, and that piece's clip was
  deleted), as live mode reads a failed plan read.
- **A refused write** (a full phone, `StorageFullError`, src/core/errors.js:9): the clips that turn's reading doesn't name are deleted first
  (step 5's stop and voice checks: a stop or a changed voice deletes nothing; a piece passed over doesn't hold it), then the run ends (the rebuild's fix round: otherwise they held the room while
  any piece was missing, a new voice's or a new day's, and every look spent a request whose clip was thrown away). It ends quietly, as the
  pack's run by itself does (keeper.js:259, `.catch(() => {})`): the storage card comes when a write of the traveller's own needs the room,
  and the panel's count shows what isn't kept.

**No Stop button of its own.** The panel's Stop stays the pack's. A run ends by itself when annai leaves the screen or the trip, or the link
goes; it is short (a day is 10 to 20 requests). `stop()` (abort, then wait for the run's end) is for the code: Remove trip awaits it beside
the pack's when the run is that trip's (trip.js:210-211), so no clip is written into a removed trip.

### 2.2 The unit and the key

**The unit is a piece: the whole text annai says there,** one request and one file per piece (Q2 (a), the main session's call of
2026-12-07, with the making call's own time limit, §2.3). Not a sentence, though today's path asks per sentence: a piece is four or five
sentences (part 1 §8.2), so a day would take 50 to 100 requests instead of 10 to 20, against OpenRouter's free models' 20 requests a minute
and 50 a day below 10 credits bought, 1,000 after (documented: openrouter.ai/docs/api-reference/limits, read 2026-12-07; annai's description
gives the daily caps and says its free voice "uses one of the free requests a day for each sentence it says", provider-openrouter/annai-plugin.json:28,
checked; that voice is first in OpenRouter's recommended Speech out, same file, `roles.recommended`). A sentence unit would gain only an
edited piece's unchanged sentences; a piece is one take (my reading: as natural as five or more) and one new branch in playback (§3).

**The text** is exactly what annai passes to `voice.say` for the piece: `Agent.remind` says `card.body` (loop.js:2217), which is
`plainReminder(kept)` (loop.js:2213; for a prepared reminder `plainWords(text)`, plan-watches.js:327) blanked of keys by
`shownWithoutSecrets(store, …, { own: true })` (loop.js:2215, 741; net.js:127). The watch's text is the piece, or for an arrival the piece
then the item's notes, trimmed (`sentences(piece, notes)`, plan-watches.js:150, 200; the spot's and the placeless item's are the piece alone,
:165, :217, checked). So:

- **One helper, `pieceSaid(item, { fallbackTz })`** in src/core/plan.js beside `pieceOf` and `pieceMoment`: the words annai says for an item's
  piece by itself, '' for none: when `pieceMoment` is `'arrived'`, `sentences(pieceOf(item), notes)` with the notes trimmed as plan-watches.js:150
  trims them; else the piece. `planWatches`' `addPiece` takes its words from it (no change in what is said), and so do the run and Say it. One
  answer, so the key the run writes is the key the voice looks up (RULES #10). `sentences` (src/core/intl.js:33) joins in the screens'
  language (no space in Japanese and Chinese), so a change of that language makes new clips for stops with notes: a spurious re-make, never
  wrong words.
- The run sends the voice `shownWithoutSecrets(store, plainWords(pieceSaid(item, { fallbackTz })), { own: true })`: the words today's path
  sends, so a key that somehow got into a piece never goes to the voice unblanked (today it can't either).

**Which pieces ("wanted"):** every plan item of the trip whose piece is said by itself (`pieceSaid` not '', plan.js:157, and `pieceMoment`
not null, :143-149) and whose start's day, in the item's own zone (its `start.tz`, else the trip's, read as live mode reads it: the first of
/trip.json's `timezones`, else the device's), is that zone's today or later (`dayIn`, src/core/time.js:109), soonest first. As rebuilt
("As built"): the plan watches marked prepared (`planOf`), so also one of an earlier day whose window is still open (a stay's check-in with
a place until its check-out); the pieces whose window is still open first, each group soonest first.
**Not other places' pieces** (part 3; Q-CN 4: chief's C561): up to five other places per meal and stop, mostly never taken, would add a request and a
clip for each of their pieces (my reading: how many pieces a day's other places carry is not counted) against a free voice's daily cap. A swap writes the item (`swapped`, plan.js:230, called at :291), so a swapped-in piece is wanted at the
next look and kept with a connection; until then it is said as today. A piece of a past day whose window has closed is not wanted, so its
clip goes in the first run that finds nothing left to make (§2.1 step 5).

**The key:** `aheadKey(first, text)` = `sha256Hex(JSON.stringify(sorted([AHEAD_FORMAT, id, providerId, baseUrl, sound, extra, text])))`, where
`sorted` (ahead.js) sorts every object's keys at every depth and keeps each array's order (as built in fix round 1; `sha256Hex` is
src/core/hash.js's); the file is `AHEAD_DIR + key`, where

- `AHEAD_FORMAT = 1`: bumped with any change to how a clip is made or what it holds, so every old clip stops matching and goes at the next run
  (LESSONS.md: "Bump a cache's format version with every change, and never teach the reader old caches"; a clip is a cache annai can make
  again, never someone's only copy);
- `id`: annai's model id of the voice (`cfg.models` key); `providerId`: its `providerId` (`modelOf`), so a record pointed at another model is
  another voice; `baseUrl`: the address its calls go to (its ability's, else its provider's: config.js:241);
- `sound`: the voice's tunables as its calls get them (`tunablesOf`, voice.js:47-51), less `stream` (how it travels) and `voices` (a list to
  choose from, refreshed from the provider). Any other change (voice, style, speed, quality) makes new clips; a spurious one costs a
  re-make, never a wrong voice;
- `extra`: its ability's and its model's Extra request fields as the config gives them, nulls included (an OpenAI-compatible voice's request
  merges them over its body, the ability's then the model's: speech-openai/index.js:232; Gemini's voice too, since 2026-12-07), so a
  voice set there is another sound;
- `text`: the words above.

Not in it: the language (no voice API annai calls takes one: speech.js:31-32, checked; a multilingual voice follows the text), the format the
phone asked for (it changes at run time: `voicePlays`, voice.js:78, 533-536; the file's own `type` says what it is), and whether a server
refused the style (`unstyled`, voice.js:80, 529-532: the clip made so is what that server gives).

**When the traveller's first voice changes after clips were made:** no key matches, so pieces go today's way until the run keeps them in the
new voice (a look comes 2 s after the Settings change) and, once no piece is left to make in the run and no piece still wanted was passed
over in it, deletes the old ones. Nothing is migrated.

### 2.3 Which voice, and the making

**Koe's voice is Speech out's first entry as the config has it, rests ignored** (as built in fix round 2, where this spec first read the
first entry that can speak). `Voice.firstVoice()` gives it as `{ id, name, providerId, baseUrl, sound, extra }` when
it is a provider's voice that can speak now (its ability on and its type running, config.js:577-580), else null; the run and the lookup
alike. Null whatever the reason: the phone's own voice first (`browser-voice`), none, or a provider's voice whose ability is off or whose
type isn't running (a plugin held on a page no worker took, failed or switched off): the lookup finds
nothing and the piece goes today's way, and the run makes none and deletes none (as rebuilt: the build had a second reading, `phoneFirst`,
which deleted every clip with the phone's own first; chief's C566).

That is also how today's path picks a voice, minus the rest: the phone's own voice is first by default (`SPEECH_DEFAULTS`,
src/core/llm/config.js:83), and a provider's voice comes ahead of it only when added by hand or by "Use the recommended models"
(`withSpeech`, src/core/llm/providers.js:78-82, checked). So part 5 does nothing for a traveller who never put a provider's voice first, a
fresh install included.

**Making:** `Voice.makeAhead(text, { voice, signal })` = today's `#clip` (voice.js:519-539) for `firstVoice()`, with two differences: it
never asks for a stream (today asked only once a tap unlocked sound, :522); and its own time limit (below). It is traced where today's voice
requests are (`this.scope`, the system's log), so Spending counts it and the trip's own Trace doesn't list it (as built in fix round 2: this
spec first traced it in the trip, which made the trip read changed since its backup). Everything else is today's: the smallest
format the phone plays (`pickOut`, `plays()`), and the voice's own retries inside the one call: asked again without its style on a 400 that
names instructions, then MP3, then WAV for a voice that refuses its format (voice.js:528-536), each remembered per voice until annai restarts
(`unstyled`, `voicePlays`). So a piece usually takes one request, and can take up to four once per voice (a phone that asks Opus first, from
a voice that refuses the style, Opus and MP3: Haiku 3.3). It benches nothing (§2.1).

**Its time limit: the voice's wait plus one second per second of speech** (`estimateSeconds(text)`, src/core/voice/stream-start.js:12: 15
characters a second, 7 for Japanese, Chinese and Korean). Why: a whole clip has the voice's wait (Speech out's "Wait for the voice", 10 s
unless set, service.js:229) until its headers, and the same again from them to its last byte (speech.js:105-119; only a stream's pieces reset
it, :153-166). Today each request is one sentence; a piece is 20 to 40 s of speech. The repo's probe (speech-openai/index.js:216-220) had Fish
Audio's whole MP3 end about 2.5, 4.6 and 5.9 s after the request for 4.8, 10.3 and 11.3 s of speech: about half a second per second, so a
30 s piece would take about 15 s (extrapolated, not measured), past the 10 s. One second per second is twice the probe's rate; the real check
measures it on the check's voice, Japanese pieces of about 250 characters included, and its pass line settles the factor (§Tests). A
250-character Japanese piece gets 10 + 36 s; 90 English words (about 540 characters), 10 + 36 s. `synthesize` gains one optional field,
`extraMs`, added to the voice's wait for that call (`timeoutMs: speech.timeoutMs + extraMs`, service.js:696); the traveller's "Wait for the
voice" is unchanged (raising it would lengthen C526's wait).

**A voice that sends uncompressed audio:**

- Gemini's voice (`gemini-speech`): asked whole, it answers 16-bit PCM at 24 kHz, or μ-law at 8 kHz decoded to 16-bit PCM, as WAV
  (plugins-official/gemini-api/speech.js:143, 228-259, checked): 48 KB or 16 KB a second of speech (arithmetic). Its voices are Gemini's
  recommended Speech out (provider-gemini's `roles.recommended`, checked).
- An OpenAI-compatible voice with its Stream switch on asks for raw PCM even when the caller plays it whole, and gets it wrapped as WAV
  (`asksPcm`: `t.stream !== false`, speech-openai/index.js:68-69, 227, 241-244, checked). The making call asks as today's path does when it
  doesn't stream, so such a voice is kept as WAV, inside §6's uncompressed range (the switch is off by default: speech-openai/index.js:214, and
  in OpenRouter's free voice's record, annai-plugin.json:399). HeyGen's and Gemini's voices through OpenRouter send only PCM whatever is asked
  (`pcmOnly`, annai-plugin.json:400-403, checked): kept as WAV, 24 kHz 48 KB/s, 44.1 kHz 88.2 KB/s (arithmetic).
- **Kept as they come, no encoder** (Q-CN 2: the user's U299; the draft said "re-encoded first"): annai's encoder (WebCodecs `AudioEncoder`,
  src/plugins/voice-browser/index.js:12-63, checked) runs at 16 kHz, and whether Safari's (added in Safari 26, documented:
  webkit.org/blog/17333) makes Opus or AAC from 24 kHz on an iPhone is unknown (the device checklist warns of 48 kHz only,
  docs/testing/device-checklist-koe.md:46-48, unchecked on a phone). Re-encoding adds a decode, a resample and a failure path for voices that
  aren't the user's (theirs returns a whole compressed clip: measured on the user's setup, machine-only notes). Draft 2.

### 2.4 Where the bytes live, and what forgets them

**`AHEAD_DIR = '/offline/voice/'` in the trip's scope,** one file per key, its `type` the clip's media type (`WriteOptions.type`,
workspace.js:20). Why there:

- It is the trip's own storage, which the workspace already gives binary files (workspace.js:112-120) and which a trip's removal frees
  (Spec §4.9): **deleted with the trip** at no cost.
- Under `/offline/`, every place that keeps annai's offline data away from the traveller's files keeps clips away too: Shiori's files tools
  refuse to write there and leave it out of `list` (src/plugins/files/index.js:47, 107, checked), the trip's Files screen and `read_trip`
  leave it out (src/ui/screens/trip.js:33, src/core/agent/trip-tools.js:306, checked).
- **Three places change.** The pack's download deletes whatever under `/offline/` it doesn't know (`have`, download.js:210, listed recursively;
  `gone`, :493): its listing leaves `AHEAD_DIR` out, so a pack download never touches a clip. The files tool's refusal (files/index.js:47) says
  "each download replaces what is in it", untrue for her voice (Opus 3.10); it becomes "The offline folder (/trip/offline/) is annai's: it
  holds the offline pack and the voice clips annai keeps for prepared pieces, which annai replaces itself, so it isn't yours to change. Keep
  your own notes elsewhere in the trip, such as /trip/notes/." (a model's words: English only). And the archive (below).

**Never in a Backup, an export or a shared trip.** Every Backup, Share and export goes through `exportArchive` → `buildArchive`
(archive.js:177-186; backup.js:338, ui/export-panel.js:94), which today takes every file of a trip (archive.js:227-231: only memory, watches
without places and photos are left out) and, with history, every log entry and the blobs they name (:215, 283). It leaves out, in one place,
files under `AHEAD_DIR`; as built, clips have no log entries ("As built"), so the history needs no filter and the trip's log position is the
archive's last entry, as before. Because no clip is read, a clip run during an export never makes it list again or fail (the one-moment rule,
Spec §12.2; my reading of :217-231). Derived content, rebuilt on another device by that device's own run. (The offline pack itself does travel
in Backups today, docs/limitations.md, "A past trip whose pack is never downloaded again keeps its older pack copies"; part 5 doesn't
change that.) A clip run leaves the trip's log as it was (its making requests
are traced in the system's log, §2.3), so it never makes the trip read changed since its last backup, and no automatic backup "after changes"
follows one.

**What forgets a clip:**

| When | How |
|---|---|
| its piece is rewritten or removed, or its window has closed and its time is before today (its item moved to a past day, say) | the next run that finds no piece left to make doesn't want its path and deletes it (§2.1 step 5), or the one a full phone refuses a write (step 3) |
| the first voice, or its settings, change | the same: every key changes |
| `AHEAD_FORMAT` is bumped by a later release | the same |
| the trip is removed | its files go with it (Spec §4.9) |
| a deleted clip's bytes | freed by the run's own delete (`dropClips`), when nothing else names them |
| the phone's own voice put first | nothing: no run makes or deletes any; they wait unplayed until their voice is first again (then they play), or until another provider's voice is first, whose run deletes them once its own are kept or refused (as rebuilt, chief's C566; a provider's voice first that can't speak now the same) |
| a trip that is never opened again | keeps the clips of its last prepared days (Q-CN 7: chief's C564, widened by C566; draft 7) |

**A full phone:** a refused write is `StorageFullError` (src/core/errors.js:9; documented at types.js:60); the clips that turn's reading
doesn't name are deleted (unless the full disk refuses the delete too: §2.1 step 5), and the run ends there, quietly (§2.1).
On an iPhone the origin may use up to 60% of the disk, and a Home Screen app the same; an origin is evicted under pressure, least recently
used first, unless `storage.persist()` is granted, which annai asks for (documented: webkit.org/blog/14403, per the inventory §3.4; annai's
ask, src/ui/platform.js:20-27). A day's clips are far below that quota (§6); a phone that is simply full is the storage card's case.

### 2.5 New state, and why it can't be avoided

- **The clip files.** They are the goal ("download what shiori will say"). The file is its own record: present means kept, its name its key.
- **In `VoiceAhead`'s memory only:** the running run (so two looks never start two), its abort, the one look timer, the "look again" mark,
  and the skipped paths. A reload has none: the next look finds what is missing, and a skipped piece is tried once more.

Nothing else: no stored job, no "stopped" mark, no per-trip progress (the panel's count is read from the plan and the folder, §5).

### 2.6 The pack's own runs on a connection the phone doesn't name (Q-CN 1: the user's U298)

Safari has no `navigator.connection`, so on an iPhone `connectionOf` says `unknown` (src/ui/platform.js:79-86, checked; documented: MDN
browser-compat-data, api/Navigator.json `connection`: Safari `version_added: false`, iOS mirrors it; both checks confirmed it). The same
finding stops the offline pack: its runs by themselves need `wifi` (main's keeper.js:259, 274), so on an iPhone an update after a plan
change, Prepare this day's new stops and a stopped download's hour-later run never start; only a tap on Download does (docs/progress.md, its
row under "The user's asks from the trip"). Q-CN 1 (a), the user's U298, gives both one answer (RULES #10), built with part 5:

- src/core/pack/keeper.js: `export const onItsOwn = (c) => c === 'wifi' || c === 'unknown'`, "whether annai's own downloads (the pack's,
  her voice's) go by themselves on this connection", used where it asks `connection() !== 'wifi'` today: `poke()` stops a by-itself download
  only on `cellular` or `offline` (on the branch :189), and `#auto`'s two checks (:266, :281). Its comments (:12-14, :184-185) say "on Wi-Fi, or a
  connection the browser doesn't name". Nothing else in it changes.
- src/ui/offline-pack.js:70-71: the line "This browser doesn't tell annai when it is on Wi-Fi, so update it here." is no longer true; on
  `unknown` the panel shows, where :71's line shows (not while the pack waits for Try again), the line of §5.
- The words that say "on Wi-Fi" for the pack: §"Entries part 5 changes".

Not taken: under Q-CN 1 (b) (the backups' rule, backup-auto.js:76-83: by themselves up to 25 MB on an unnamed connection, beyond that a tap) both would
need a size count and a hold; under (c) nothing here changes, and a tap on Download makes both on an iPhone.

---

## 3. Playback

**The one place:** an utterance (`Utterance`, src/core/voice/speaker.js:242) begun with a kept clip plays that clip for its whole text before
its sentence loop. `Voice.say(text, { test, trip })` (voice.js:439-443, today `say(text, o)` with `o.test` only) starts the lookup
(`#ahead(text, trip)`: `firstVoice()`, `aheadKey`, `ws.read(trip, AHEAD_DIR + key)`) and passes the promise to `Speaker.begin({ reply,
test, ahead })` (speaker.js:206), which hands it to the `Utterance`; so the clip waits its turn in the speaker's queue like any line (`#last`,
:215). `ws.read` gives undefined for no file and throws when the file's content is missing from storage (workspace.js:80-89): both, a first
voice that is none or the phone's own, and any other failure resolve null; a file `{ entry, bytes }` resolves `{ clip: { data: bytes,
mediaType: entry.type }, voice }` (the `Clip` shape, src/core/voice/platform.js:4; `voice` the first voice's speech-out entry, for `#spoke`).

In `Utterance.#run` (speaker.js:324), before the loop over sentences:

- No `ahead`, or it resolves null: today's loop, unchanged.
- A clip: the session type as today (`playback`, mapped to `ambient` with Keep my music playing on; not under an open microphone:
  speaker.js:335, voice.js:219-221), then `platform.player.play(clip, { signal, onLevel })` (the one `<audio>` player, voice-browser/index.js:328,
  its `play` at :505). The voice that spoke is the first voice (`#spoke(voice)`).
  - **A clip is one take, so its `Spoken` counts it as one sentence:** `sentences: [text]`; it ends: `said: 1`; the traveller stops it (a
    tap): `cut: { index: 0, at: wordStart(text, fraction) }` (speaker.js:55), so `heard` is the words up to where she stopped, back to a space:
    empty for a Japanese or Chinese piece, which has none. Nothing on these paths reads it: `Agent.remind` drops the result (loop.js:2217),
    Say it reads only `failed` (item.js:102-103).
  - `NotAllowedError` (the page may not play sound): as today, `onBlocked` and `failed: 'blocked'` (speaker.js:389-392).
  - Any other failure (a file that won't decode): **today's loop at once, from the first sentence**, with nothing benched. The clip isn't
    deleted (Calls to confirm: it can only come from a format this phone said it plays).
- A test utterance (Settings' Test) passes no `ahead`.

Read-aheads (`#prefetch`, speaker.js:432-438) run only in the loop, so a kept clip makes no request at all.

**Who passes `trip`:** `Agent.remind` for a prepared reminder only (`kept.prepared`): `this.voice?.say(card.body, { trip: scope })`
(loop.js:2217; `scope` is the trip in play's conversation, where the plan's firings are delivered, part 1 §7.1). And Say it (§4). Nothing else
looks up a clip.

**Every path that says a piece** goes through `Agent.remind` (part 1 §5; with two halves `Halves.#pieces` → Kokoro's `remind`,
halves.js:1394-1400, checked):

| Path | What part 5 changes |
|---|---|
| Arriving at a stop (`arrived`) | its text is the piece then its notes: one clip of both; notes edited since: no match, today's path |
| A spot's circle (`near`) | its clip |
| A time piece (`start`) | its clip |
| Say it in an item's details | its clip (a stop's piece, then its notes, §4) |
| Live open (Koe · Realtime) | the same as today but for the clip: annai cuts her turn and says the piece through `voice.say` (part 1 §6.2), so the clip plays there, and the live session holds back while annai's voice speaks as today: it asks `voice.speaker.speaking`, which counts the kept clip's utterance (koe/live.js:441-443, checked) |
| Keep my music playing on | the clip plays as `ambient`: over the traveller's music at full volume, not lowered, silent in silent mode (Spec §10.1; inventory §5(b), documented from WebKit's source); WebKit's documents say Ambient sound may stop with the phone locked or another app (Maps) in front: not measured, the user's check 4as (Haiku 1.7) |
| Keep my music playing off | as `playback`: it pauses their music, which doesn't come back by itself: **the user's report of 2026-11-21, unchanged by clips** (the inventory §5(b), documented from WebKit's source) |
| Before the first tap in annai | unchanged: a prepared piece is said only with `voice.unlocked` (loop.js:2208); the card alone, silent (Q-BF 3) |
| Voice off | unchanged: nothing said |
| The first voice resting after a hang | **the clip plays**: the lookup ignores rests (§2.3), where today's path would go to the phone's own voice for 3 minutes |
| No connection, or a link that reads online but doesn't answer | the clip plays at once; with none, today's path (§7) |

No music is built in, and nothing here touches the audio session's types (the user's "Text, then clips (Recommended)").

---

## 4. Item-end lines, reminders, Say it, the phone-voice option

**Item-end lines: no clips** (Q-CN 3: the user's U300). annai's line at an item's end is made as it fires from where the traveller is: the distance to
the next stop from the fix, the minutes, and the time to leave (`endWords`, plan-watches.js:540-584, checked). Only its first two sentences
("…: its planned time is over.", "Next on the plan: … at …") are known ahead. A clip would need sentence keys (§2.2) and would switch voice
mid-line on a dead link. Offline the phone's voice says it, as today; on a dead link C526's wait stays for it (§7). Draft 3.

**Reminders: no clips** (Q-CN 3: the user's U300). Online, Shiori's own reminders wake her and she says her own words (live.js:1724, per part 1 §5);
the plan's own (leave, late, coming-up) are made from the plan and the fix at the moment (plan-watches.js). A kept fallback would play only
offline or on a dead link, from a watch file (`/watches/`, a second source for the run), and most would never be used. Draft 3.

**Say it** (src/ui/screens/item.js:85-110, checked: today `ctx.voice.say(pieceWords(item))`) says what annai says there:
`shownWithoutSecrets(ctx.store, plainWords(pieceSaid(item, { fallbackTz: tz })), { own: true })` with `{ trip }`, so the preview is the real
thing and plays the kept clip, offline too; it also lets the traveller check a day's voice in airplane mode (Q3 (a), the main session's call
of 2026-12-07; it changes its own call of part 1, the piece alone). **The section shows the same words** (`plainWords(pieceSaid(…))` in place
of `pieceWords(item)`, item.js:86), so a stop with notes reads its piece, then its notes, as Say it and the arrival say them (Opus 2.5); its
"When you arrive" line is unchanged.

**The phone-voice option: not built now; spec'd only as what changes if check 4bf says yes,** and kept as its own row in docs/progress.md
("Plan ahead, part 5's phone-voice option", waiting on 4bf), so the pick isn't lost when part 5 closes (Opus 1.3). (The phone's own voice
lowers the music and lets it come back, as one WebKit bug report says for iOS 17: documented, bugs.webkit.org/show_bug.cgi?id=278598, one
reporter; unchecked on the user's iOS.) Then: one switch under Keep my music playing in Settings → Voice, shown only with it on, "Say what
Shiori prepared in the phone's own voice, so your music is lowered and comes back" (words to settle then); on, `Agent.remind` passes
`{ phone: true }` for a prepared reminder, and the utterance uses the phone's own voice only (no kept clip, no provider's voice). Clips stay
made: the switch off, or the music switch off, they play again. If 4bf says no, nothing. Part 5's build doesn't wait for it.

---

## 5. On the screens, and the words in four languages

**One line in the trip's Offline pack panel** (`packPanel`, src/ui/offline-pack.js:88-127; Q8 (a), the main session's call), after the
pack's own lines, read from `ctx.ahead.status(trip)` → `{ kept, total } | null`: the trip's wanted pieces (§2.2) and how many of their paths
have a file. Null, and no line, when the first voice is no provider's that can speak now (the phone's own first, say) or no piece is
ahead. The panel draws again (`draw`, offline-pack.js:98-112) on the run's `onChange` as on the keeper's (:116-124), so the count climbs while it is
open. No progress line, no button, no failure text (the Trace
shows each making request and its error under System or Everything, not in the trip's own Trace: speech.js:79-84, as built). The Itinerary's
pack line is unchanged.

| | The line |
|---|---|
| en | Shiori's voice for what she says at each stop from today on: {0} of {1} kept on this phone, for when there's no connection. |
| ja | 今日以降の各立ち寄り先での案内は、{1}件中{0}件がShioriの声でこの端末に保存済みです。オフラインでも再生できます。 |
| zh-Hans | 今天及以后每一站的讲解已用 Shiori 的声音保存在这部手机上（{0}/{1} 段），没有网络时也能播放。 |
| zh-Hant | 今天及之後每一站的導覽已用 Shiori 的聲音儲存在這支手機上（{0}/{1} 段），沒有網路時也能播放。 |

(The lines as built, fix round 1: "from today on" says which pieces are counted; the first draft's lines lacked it.)

Why these words: a piece is "what she says at each stop" in part 4's line and 各立ち寄り先での案内 / 每一站的讲解 / 每一站的導覽 in its
translations (l10n/*.tsv, fg3aku, checked); "for when there's no connection" opens the pack panel's own line (1mpvke9:
オフラインでも使えるように / 供没有网络时使用 / 供沒有網路時使用); 声 / 声音 / 聲音 is the glossary's voice (glossary.tsv:72); この端末 is
ja-style's "this phone", 这部手机 / 這支手機 the zh files' (voice.js's lines, checked); 件 counts items (ja-style rule 6), 段 a spoken passage
(zh-style rule 6 leaves it open; my reading). `{0}` = kept, `{1}` = total (`num()`); no plural forms.

**The pack's line on a connection the phone doesn't name** (Q-CN 1: the user's U298, §2.6), in place of 1vwbp7l and beside p6stxk (whose Wi-Fi
wording stays for Android):

| | The line |
|---|---|
| en | annai keeps it up to date by itself while this conversation is open, on any connection: this browser doesn't say whether it is on Wi-Fi. |
| ja | このブラウザではWi-Fiかどうかを確認できないため、この会話を開いている間は、どの接続でも自動で最新の状態に保たれます。 |
| zh-Hans | 此浏览器无法告诉 annai 是否连着 Wi-Fi，所以只要这个对话开着，annai 在任何网络下都会自动更新离线包。 |
| zh-Hant | 此瀏覽器無法告訴 annai 是否連上 Wi-Fi，所以只要這個對話開著，annai 在任何網路下都會自動更新離線資料包。 |

They follow 1vwbp7l's and p6stxk's translations (l10n/*.tsv:1433-1434, checked). Each line gets a native speaker's re-read before merge, as
the l10n check asks.

Nothing else on screen is new: the "Prepared by Shiori" card, the conversation's line, "Not heard" and the Trace are as part 1 left them. A
piece said from its clip makes no speech-out request, so the Trace has no voice line for it (the reminder's line stays).

---

## 6. Size, spend and limits

Each number with its reason (RULES #11). None of the user's own figures are used: theirs are in the machine-only notes, and the real check
(§Tests) measures a free voice.

| Number | Value | Reason |
|---|---|---|
| a piece | 20 to 40 s of speech | the skill's 60 to 90 words, or 150 to 250 Japanese characters (part 1 §8.2, §10: about 150 words a minute, 6 characters a second; estimates, not measured on a voice) |
| pieces a day | 10 to 20 (my reading) | part 1's checks wrote 4 to 6 spots in 46 km; part 4's real check put pieces on every meal and stop of 3- to 6-item days; a long drive has more. The real check counts a day |
| a day's speech | 200 to 800 s | the two rows above (arithmetic) |
| MP3 | 16 KB/s at 128 kbit/s: 3.2 to 12.8 MB a day | measured: OpenRouter's free voice sends 128 kbit/s MP3, 16,000 bytes a second of speech, and a day came to 3.9 to 7.8 MB in English, 6.1 to 12.1 MB in Japanese (the real check, 2026-12-07); 128 is also the nominal MP3 rate annai's own speech type compares against (speech-openai/index.js:215-217, checked); a voice at 64 kbit/s would take half |
| Opus | 3 to 4 KB/s: 0.6 to 3.2 MB a day | 24 to 32 kbit/s (annai's own Opus encoder runs at 24 kbit/s, voice-browser/index.js:13, checked; a provider's Opus is unpublished: guess) |
| uncompressed (Gemini's full quality, PCM-only voices, a voice with its Stream switch on) | 48 to 88 KB/s: 10 to 70 MB a day | 16-bit mono at 24 or 44.1 kHz (arithmetic); Gemini's phone quality 16 KB/s, 3.2 to 12.8 MB a day (μ-law 8 kHz kept as 16-bit WAV) |
| days kept | from today on, every prepared day | the goal: kept before going "out in the wild"; a piece whose window has closed and whose time is before today frees its clip at the first run that finds nothing left to make with none passed over in it still missing (§2.1 step 5) (a stay's check-in with a place keeps its clip until its check-out, §2.2) |
| a phone's room | far below the quota | up to 60% of the disk for the origin (documented, webkit.org/blog/14403, per the inventory) |
| requests | 1 a piece, one at a time (up to 4 where the voice first refuses its style and its format, once per voice) | §2.2, §2.3; one at a time as the pack (download.js:61, "no service is asked twice at once"), under a free voice's 20 a minute when a piece takes 3 s or more to make (my reading); the real check measures the making time and says whether more at once is worth it |
| a making request's limit | the voice's wait + 1 s per second of the piece's estimated speech, to the answer's headers (plus an allowance for the upload from its size, sendMs, uploads.js:165) and again from them to its last byte | §2.3: twice the repo's probe's rate; the real check's pass line settles the factor (every making ended, whole, under half of one such limit) |
| a look after an event | 2 s | as the keeper's after a poke (keeper.js:30): a burst of writes settles into one look; a piece patched again after it costs one more request (my reading) |
| caps | none on clips, bytes or a run | no cap until a real need (RULES #11); a run is bounded by the pieces wanted |

**Spend.** The making requests go through `llm.synthesize` → `speechCall` (service.js:694-697), which prices each by its characters and
traces it as a `net.request` with its `cost` (speech.js:103, 79-84, checked), in the system's log as every speech-out request is (§2.3, as
built). Settings → Models → Spending sums every scope's priced `net.request` (budgets.js:66-90, checked), so they count as today's voice
calls do; the trip's own cost doesn't show them.
Arithmetic from the prices annai's descriptions list, for 3,600 to 10,800 characters a day (10 to 20 pieces of 60 to 90 words, about 6
characters a word with spaces; my estimate): gpt-4o-mini-tts at $18 per million characters (OpenAI's estimate, provider-openai's note)
$0.06 to $0.19; tts-1-hd at $30: $0.11 to $0.32; Grok's voice at $0.62: under a cent; OpenRouter's free voice $0 (annai-plugin.json, checked).
An edit costs one piece again.

**Spend per day isn't read** (Q6 (b), the main session's call): the run doesn't stop at it. A clip request replaces the one saying the piece
online would make, Spending counts it as a voice call, and a priced voice's making requests count in the day's spend that Shiori's turns
read (budgets.js:12, :66-90), as the same piece said online would; the turns that write pieces already stop at the limit (loop.js:2640), so a
paid voice's clips can bring her turns to it. It saves an option, its wiring and a
store-wide read before each clip.

**Free voices' caps.** One request a piece keeps a day well under 50; preparing several days at once on a free voice below 10 credits can
reach it, and where Shiori runs on OpenRouter's free models her own requests share the same 50 a day: the run ends at the second refusal in
a row (`rate`; as rebuilt, the first passes its piece over),
and that day the free voice's live speaking, and Shiori's on free models, fall to the next in their lists (documented: the limits page above).
Q-CN 6: chief's C563, draft 6.

---

## 7. The 10 s wait (C526) after part 5

Today a piece on a link that reads online but doesn't answer waits for the first voice up to its 10 s, then the phone's voice says it, and the
voice rests 3 minutes (docs/limitations.md:1876-1881; the hanging-voice look, machine-only). With part 5, **a piece whose voice is kept makes
no voice request**, so it starts at once, also while the voice rests (§3). What still waits: a piece with no kept clip yet (written or
rewritten since the last run with a connection), annai's reminders and end lines, and Shiori's lines.

**The entry's words after part 5** (for the main session: narrower than what chief approved; whether it needs chief again is its call):

### A spoken line on a link that reads online but doesn't answer starts about 10 s late
- **Kind:** known limitation.
- **What the traveller sees:** with a provider's voice ahead of the phone's own in Settings → Models → Speech out (where a voice added there by
  hand goes, or "Use the recommended models" puts one; with the phone's own voice first, as it is by default, nothing waits), on a link that
  reads online but doesn't answer (a captive Wi-Fi, a tunnel's edge, a dead spot with the connection still up), the first spoken sentence
  after a quiet spell (annai's reminder or end line, Shiori's line, or a prepared piece whose voice isn't kept on the phone yet) starts about
  10 s late, up to about 20 s when the voice's headers come just in time or two network voices are ahead; the dock is busy and silent
  meanwhile, and a piece's or reminder's card is already shown; then the phone's own voice says it. The network voice then rests 3 minutes, so
  what follows is said at once; a long dead stretch pays the wait again after each rest. A link that dies mid-line leaves a gap of about 7 s
  and the voice changes; a streamed voice (one with the Stream switch on; not the user's setup) that stalls after starting says its sentence
  again from its start. With no link at all nothing waits. A prepared piece whose voice is kept on the phone (plan ahead's part 5) is said at
  once in that voice when its clip plays, with no request, also while the voice rests. The wait is Speech out's "Wait for the voice" (10 s unless set).
- **Why:** in the user's trace such hangs are rare and a long sentence's real answer takes several seconds, so a shorter wait would cut
  healthy answers and put the phone's lesser voice on for 3 minutes; a prepared piece's voice kept on the phone makes no voice request at all when it plays.
- **Revisit when:** a drive's trace shows more voice requests ending at the limit, or the user reports a late piece.
- **Approved:** 2026-12-06, chief's decision C526 (not the user's words), Q-CF option (a); undo: "shorten the wait for the first words". It
  bears on the user's points 1 and 4 (2026-11-29, spotty internet).

**README** (line 71, checked): "…a spoken line (a prepared piece whose voice isn't kept on the phone yet, a reminder, her words) can start
about 10 s late…".

---

# Known-limitation drafts

For chief's questions Q-CN 1 to 7 (docs/progress.md), one each, in their recommended answers. Each was answered so on 2026-12-07 (Q-CN 1 to 3
by the user's picks U298 to U300, Q-CN 4 to 7 by chief's decisions C561 to C564, draft 7 widened by chief's C566) and is written in
docs/limitations.md as built, each with its README line; where an entry and its draft differ, the entry holds.

### 1. On an iPhone, the offline pack and her voice download over mobile data too (Q-CN 1)
- **Kind:** known limitation.
- **What the traveller sees:** on an iPhone (and in Safari on a computer), annai brings the trip's offline pack up to date and keeps Shiori's
  voice for prepared pieces by itself on whatever connection it has, mobile data included: a pack is a few MB; her voice about 0.2 to 0.6 MB a
  piece as MP3 (a few MB for a day), and again for a piece rewritten on the road. On an Android phone both wait for Wi-Fi, as the pack did; a
  tap on Download goes on over mobile data anywhere.
- **Why:** Safari doesn't tell a web page whether it is on Wi-Fi (documented: MDN browser-compat-data, `Navigator.connection`, Safari
  unsupported), so "only on Wi-Fi" means never by itself on an iPhone: before this, the pack's own updates (after a plan change, Prepare this
  day's new stops, a stopped download's hour-later run) never started there. Saying the pieces online on the day would spend about the same
  data (my reading), and Shiori needed a connection to write them.
- **Revisit when:** Safari gains `navigator.connection`, or a traveller reports mobile data spent this way.

### 2. With a voice that sends uncompressed audio, a day's kept voice is about 10 to 70 MB (Q-CN 2)
- **Kind:** known limitation.
- **What the traveller sees:** with Gemini's voice (its recommended Speech out), another voice that sends only uncompressed audio, or a voice
  with its Stream switch on, first in Speech out, each kept piece is kept as it came: about 1 to 3.5 MB a piece at full quality (about a third
  at Gemini's phone quality), so a day takes about 10 to 70 MB of the phone's room. A compressed voice (MP3) takes a third to a tenth of that.
- **Why:** turning it into a compressed file on the phone needs annai's encoder at the voice's rate, which isn't known to work on an iPhone
  (annai encodes at 16 kHz; Safari may take 48 kHz only), and adds a failure path for voices that aren't the usual choice. The draft the user
  read said such audio would be re-encoded first.
- **Revisit when:** a phone runs short of room with such a voice, or the encoder is shown to make Opus or AAC at 24 kHz on an iPhone.

### 3. annai's line at an item's end and Shiori's reminders have no kept voice (Q-CN 3)
- **Kind:** known limitation.
- **What the traveller sees:** with no connection, annai's line at an item's end (its time is over, what is next, how far, when to leave) and
  Shiori's reminders are said in the phone's own voice where it speaks offline, else shown on their card, while the pieces around them are in
  her kept voice; on a link that reads online but doesn't answer they still start about 10 s late (the entry "A spoken line on a link that
  reads online but doesn't answer starts about 10 s late").
- **Why:** an end line is made as it fires, from where the traveller is and what is next (only its first two sentences are known ahead); a
  reminder's words are Shiori's, said by her online, and the plan's own are made from the plan and the fix at the moment. Keeping them would
  take a second making path for lines mostly never said offline. It narrows the user's point 1 (2026-11-29), "what shiori will say on what
  waypoint where (also maybe at what time)", to the pieces.
- **Revisit when:** a drive's trace shows many such lines said in the phone's voice for lack of a connection.

### 4. Other places' pieces have no kept voice (Q-CN 4)
- **Kind:** known limitation.
- **What the traveller sees:** a meal or stop's other places (part 3) can carry pieces of their own; those aren't kept ahead. After a swap
  with no connection, the new place's piece is said in the phone's own voice where it speaks offline, else shown on its card; with a
  connection it is said in her voice online, and kept a few seconds later.
- **Why:** up to five other places per meal and stop, mostly never taken, would double a day's requests and room, against a free voice's
  daily cap. A narrowing of the agreed "a spoken clip per piece".
- **Revisit when:** a traveller reports a swapped place's piece in the phone's voice, or drives show swaps made offline are common.

### 5. Her voice is kept only while annai is on screen with that trip open (Q-CN 5)
- **Kind:** known limitation.
- **What the traveller sees:** annai keeps Shiori's voice for each prepared piece by itself only while annai is on the phone's screen with that
  trip's conversation open and a connection (on an Android phone, Wi-Fi). While it works the screen stays on (with "Keep the screen on while
  GPS is on or Shiori is working" on, as it is unless turned off), so auto-lock doesn't stop it; the side button, another app in front or
  another conversation pause it, and it goes on the next time annai is on screen with the trip open. The trip's Offline pack panel says how
  many are kept. A piece without its kept voice is said as today: in the provider's voice online, in the phone's own voice offline where it
  speaks, else on its card.
- **Why:** a web page does no work in the background on an iPhone (the entry "With another app in front, annai only sends its time reminders,
  as notifications"); pieces are kept from 2 s after they are written, while her turn holds the screen, so a day prepared by Prepare this day
  is kept by the time she is done or in the minutes after (the real checks: 2026-12-07, she wrote each day's pieces in one call near her
  turn's end, none kept at her closing line, 6 English pieces about 25 s later, 8 Japanese about 100 s later; 2026-12-08, English written as
  she went, 10 of 10 kept at her closing, Japanese 0 of 7, all kept 37 s later). Limit (a)'s family.
- **Revisit when:** a drive shows pieces said in the phone's voice because their voice wasn't kept, or a native shell is built, or WebKit lets
  an installed web app work in the background.

### 6. With a free voice, keeping a day's voice uses that day's free requests (Q-CN 6)
- **Kind:** known limitation.
- **What the traveller sees:** with a free voice first in Speech out whose provider caps free requests (OpenRouter's free models: 50 a day
  until 10 credits have been bought, 1,000 after, and 20 a minute), each kept piece takes one: a day is 10 to 20, more after Shiori's patches.
  Where Shiori herself runs on that provider's free models, her requests share the same daily cap. Keeping several prepared days at once can
  reach it: the rest is kept on a later day, and that day the free voice's own speaking, and Shiori's on free models, fall to the next in
  their lists (or the phone's own voice).
- **Why:** each piece is one request, the fewest a kept piece can take; the cap is the provider's (documented:
  openrouter.ai/docs/api-reference/limits).
- **Revisit when:** a traveller on a free voice reports her voice or Shiori stopping after preparing days.

### 7. A past trip never opened again keeps the voice kept for its last prepared days (Q-CN 7)
- **Kind:** known limitation.
- **What the traveller sees:** nothing on screen. A trip's kept voice for days that have passed goes the next time that trip is open with a
  connection and a provider's voice first; a trip never opened again keeps it (a few MB a day) until the trip is removed. With the phone's own
  voice put first in Speech out, every trip keeps its kept voice, unplayed, until a provider's voice is first again or the trip is removed,
  and the panel's voice line is hidden meanwhile (chief's C566, widening chief's C564). It is never in a Backup.
- **Why:** the clean-up runs with the trip open, as the offline pack's does (the approved entry "A past trip whose pack is never downloaded
  again keeps its older pack copies", C155); a sweep over every trip at each start would read every trip's plan for a small amount.
- **Revisit when:** a phone runs short with past trips kept.

**Entries part 5 changes** (words for the main session, with the merge):

- C526's entry: §7 above.
- Part 1's limit (a), "A prepared piece is said only while annai is on screen…" (docs/limitations.md:422-428): its last sentence, "Until her
  voice is made ahead (plan ahead's part 5), a piece due with no connection is said in the phone's own voice where it speaks offline, else
  shown on its card alone.", becomes "With no connection, a piece is said in Shiori's voice when that is kept on the phone (plan ahead's part
  5, with a provider's voice first in Speech out), else in the phone's own voice where it speaks offline, else shown on its card alone." Its
  approved field stays: the user's "Text, then clips (Recommended)" covers it.
- Under Q-CN 1 (a), the pack's words: "A stopped offline-pack download goes on by itself an hour later" (docs/limitations.md:1678-1684): "on
  Wi-Fi, after a download stops" → "on Wi-Fi (on an iPhone, on any connection), after a download stops"; the editions entry
  (docs/limitations.md:771-772): "until the next download on Wi-Fi" and "once on Wi-Fi" → "…by itself (on Wi-Fi; on an iPhone, on any
  connection)"; README line 25 "kept up to date on Wi-Fi", line 130 "with its next download on Wi-Fi" and line 131 "goes on by itself an
  hour later on Wi-Fi (a hotspot says Wi-Fi too)": each adds "(on an iPhone, on any connection)". Their approvals stand (the change widens
  when, not what); the new behaviour is draft 1's.
- "With no connection, an item's end gets annai's own line…" (docs/limitations.md:559-564): unchanged; part 5 gives end lines no clips (draft
  3), and its Revisit ("or part 5's clips make more prepared words worth it") still holds.

---

# Every place the change must reach

**Stored data and its readers**
- src/core/voice/ahead.js (new): `AHEAD_DIR`, `AHEAD_FORMAT`, `aheadKey(first, text)`, `wantedAhead({ ws, store, scope, first, now, tz })`
  (§2.2: `{ path, text }[]`, the open windows first, soonest first; as rebuilt, from `planOf`'s watches), `keepClip`, `dropClips`, and
  `VoiceAhead({ store, ws, agent, voice, connection, visible, hold, tz })` (`tz`: the device's zone, as main.js gives `Chats`, :182): its
  listeners and timer (§2.1), `look()`, `status(scope)` (§5's counts), `onChange(fn)`, `stop()`, `dispose()`. Named "ahead", not "keep" or
  "kept": Settings → Voice's "Keep voice clips" is the traveller's recordings (src/core/voice/settings.js:3-6, src/ui/screens/voice.js:55,
  src/core/voice/voice.js:247), and src/core/llm/kept.js exists (Haiku 3.5).
- src/core/plan.js: `pieceSaid(item, { fallbackTz })` (§2.2).
- src/core/live/plan-watches.js: `addPiece` (called at :167, 202, 219) takes its words from `pieceSaid` (:159); nothing said changes. As built:
  `windowCloses` (fix round 2), and `planOf(ws, trip, tz)` (the rebuild), Live's `#planOf` moved as is and shared.
- src/core/live/live.js (the rebuild): `#planOf` is one call to `planOf`.
- src/core/voice/voice.js: `firstVoice()`; `makeAhead(text, { voice, signal })` (today's `#clip` for that voice, no stream and the `extraMs`;
  as built, traced in the system's log); `say(text, { test, trip })` with the lookup `#ahead(text, trip)`.
- src/core/llm/service.js `synthesize`: `extraMs` (§2.3).
- src/core/voice/speaker.js: `Speaker.begin({ reply, test, ahead })`; `Utterance` takes `ahead` and plays it before its loop, its `Spoken` one
  sentence (§3).
- src/core/agent/loop.js: `remind` passes `{ trip: scope }` to `voice.say` for a prepared reminder (:2217).
- src/core/pack/keeper.js (Q-CN 1: the user's U298, §2.6): `onItsOwn`, at :189, 266, 281, and its comments. Nothing for clips.
- src/core/pack/download.js: `have` (:210) leaves `AHEAD_DIR` out, so `gone` (:493) never deletes a clip.
- src/core/archive.js: `buildArchive` leaves out files under `AHEAD_DIR` (as built, the files only: clips have no log entries, so the
  history is unfiltered and the seq is its last entry's, as before).
- src/plugins/files/index.js:47: the refusal's words (§2.4).
- src/app/main.js: `VoiceAhead` beside `PackKeeper` (:212, the keeper :209), with `connection` and `visible` as the keeper's, `voice`, and
  `hold: (job) => awake.during(job)` (the branch's main.js:212, the keep-awake :205); the three listeners (:217-219) call `ahead.look()` too; `ahead` in the
  shell's context
  beside `pack`.

**Screens**
- src/ui/offline-pack.js: the voice line, drawn again on `ahead.onChange` too (§5); under Q-CN 1, the pack's line on `unknown` (:70-71).
- src/ui/screens/item.js: the section's words and Say it from `pieceSaid`, with `{ trip }` (§4).
- src/ui/screens/trip.js `removeTripNow`: awaits `ctx.ahead.stop()` beside the pack's when the run is that trip's (:210-211).

**Unchanged, checked:** trip.js's Files and trip-tools (leave `/offline/` out), `loadPack` (reads only its manifest's files), the pack's
status (`have` with extra paths changes nothing, keeper.js:96), the plan item schema, Live (but where its `#planOf` reads, as rebuilt), the
relay, transcripts, the Trace.

**Words:** the panel's voice line and, under Q-CN 1, the pack's line, in English and l10n/ja.json, zh-Hans.json, zh-Hant.json (and their .tsv
rows with a note); the files tool's refusal is a model's English. The strings check passes. `npm run stamp` after the src change.

**Docs**
- The main spec: §10.1 (a prepared piece's kept voice, played before the voice list; the first voice's rests don't hold it back), §11.5 (her
  voice kept for the open trip's pieces: when, where, what forgets it; under Q-CN 1, the pack's "whenever the phone is on Wi-Fi" and "stops
  when the phone leaves Wi-Fi" become Wi-Fi or a connection the browser doesn't name, stopping on named mobile data or none), §12.2 (the kept
  voice is never exported), §4.9 (it keeps no history, as the pack).
- Part 1's spec, "Part 5" paragraph (:89-90): a pointer to this spec.
- README: the Itinerary section (line 50), one line ("With a provider's voice first in Speech out, annai keeps Shiori's voice for each
  prepared piece on the phone, while annai is on screen with the trip open, so it is said in her voice with no connection; the trip's
  Offline pack panel says how many are kept."); line 71's words (§7); Q-CN 1's lines; a line for each limitation agreed.
- docs/limitations.md: §7's words, limit (a)'s sentence, the pack's words, the drafts agreed (the main session).
- docs/progress.md: part 5's row; the row "On an iPhone the offline pack never downloads by itself" closes with it under Q-CN 1 (a); the
  phone-voice option's row stays open; "Your checks": the phone check below (the main session).

---

# Tests

## Unit (test/unit)

- **voice-ahead.test.js (new):** `aheadKey`: the same inputs give the same key; another text, voice, provider model, style, speed or quality
  gives another; `stream`, `voices` and the asked format don't change it. `wantedAhead`: one per piece with a moment from today on or a
  window still open, the open windows first, each soonest first; "today" in the item's own zone (an item at 00:30 in its zone, the device in
  another); none for a past day whose window has closed, an untimed or all-day item, an item with no piece; none for other places' pieces; an
  arrival's text is the piece then its trimmed notes, a spot's and a time piece's the piece alone; a stay's check-in with a place wanted,
  among those still to come, until its booking's check-out, past midnight too (as rebuilt); with no first voice (`firstVoice` null, as for
  the phone's own, none, or one whose ability is off or whose type isn't running) none made and none deleted, and no request for the kept
  clips once their voice is first again (as rebuilt).
  `VoiceAhead`: a write of a plan file, `/trip.json` or a `/llm/` record (the roles, a model or a provider) starts a run 2 s later, its own
  clip writes and a photo upload's record don't;
  the gate (hidden, not a trip, `cellular`, `offline`: no run; `wifi`, `unknown`: a run); one run at a time, and a look during a run looks
  once more at its end; makes only the missing, soonest first, writing `AHEAD_DIR + key` with the clip's type; finds a piece written during the
  run; once no piece is left to make in the run deletes a file no wanted path names, with no log entry, and a run with nothing to do writes
  nothing (as built); none while a piece still wanted that was passed over in this run is still missing (a refused one holds none back), and none when the first voice
  changed or the run was stopped during that turn's reading (the rebuild's fix round); a voice dropping during a run deletes no other
  voice's clip, and a change of mind costs one request (as rebuilt); a plan read that fails ends the run with nothing deleted (as rebuilt);
  `bad-request` and `context` skip that piece until its text or the voices' records change, the rest are made; any other failure (each kind
  §2.1's list names, and a plugin's own error) passes its piece over for that run only, and a second in a row ends it, nothing skipped,
  nothing scheduled, an answer between them breaking the row (as rebuilt); a full phone deletes what that turn's reading doesn't name, not held
  back by a piece passed over in the run, and ends the run quietly (the rebuild's fix round), and a look during it asks nothing more; a full disk
  that refuses the delete too ends the run on the failure with the old clips kept, and with room again the first run that finds no piece
  left to make, with none passed over in it still missing, deletes them; the run waits for
  `llm.ready`; `stop()` aborts and settles after the run's last write; each run that makes a clip goes through `hold` (a fake counts it).
- **The same text both ways:** for a stop with notes, a spot and a time piece, the text the run sends the voice equals what `Agent.remind`
  passes to `voice.say` (agent kit with a fake voice), a piece holding a stored key included (both blanked), in English and Japanese.
- **voice-speaker.test.js:** an utterance with a kept clip plays it through `player.play` and calls `synthesize` for nothing; it ends with
  `sentences: [text]` and `said: 1`; a stop mid-clip gives `cut: { index: 0, at }`, `heard` the words to there in English and '' in Japanese;
  `NotAllowedError` gives `failed: 'blocked'` and `onBlocked`; any other failure plays today's loop from the first sentence and benches
  nothing; null plays today's loop; queued behind an utterance already speaking; a test utterance never looks one up.
- **voice tests:** `firstVoice` is null for the phone's own first, none, an ability switched off or a type not running, never the voice
  after it, and a resting first voice is still the first; the lookup resolves null for no file, a missing blob, a read that throws and a
  phone's-own first voice; `makeAhead` asks no stream with sound unlocked, traces in the system's log (as built), and passes the estimate as
  `extraMs` (voice-service.test.js).
- **agent-voice.test.js / halves-voice.test.js:** a prepared reminder's `say` carries `{ trip }`; another reminder's doesn't; with the first
  voice benched, a piece with a kept clip plays it (no request) while a reminder goes to the next voice.
- **pack-keeper.test.js** (Q-CN 1: the user's U298): on `unknown` an outdated pack comes by itself as on Wi-Fi; a run annai began by itself stops on
  `cellular` or `offline`, not on `unknown`. The kit's default connection is `cellular` (pack-keeper.test.js:27: no run by itself, so a test's own downloads
  never race one); the tests on `unknown` pass it.
- **offline-pack's words** (Q-CN 1: the user's U298): `packWords` on `unknown` gives §5's line, not 1vwbp7l's.
- **pack-download.test.js:** a download leaves `/offline/voice/` files as they were.
- **llm-speech.test.js:** `synthesize` with `extraMs` times out at the voice's wait plus it (a fake fetch answering after the wait but within
  it succeeds; after both fails as `timeout`); without, as today.
- **archive.test.js:** a Backup with history, a Share and a trip export of a trip with kept clips carry no file under `/offline/voice/`, no
  history entry for one and no blob only they name; a clip written and deleted during an export doesn't make it list again; a Backup made
  right after a clip write records the trip's last seq, so the trip reads backed up.
- **plan.test.js / live-plan-watches.test.js:** `pieceSaid` for each `pieceMoment`, notes trimmed; the watches' fallbacks unchanged.
- **files tool:** the refusal's new words.
- **strings and l10n tests:** the lines in ja, zh-Hans and zh-Hant.

## End to end (test/e2e/plan-ahead.spec.js, Chromium and WebKit)

With the stand-in voice first in Speech out (the spec's `speechOut` helper, plan-ahead.spec.js:57-63) and a trip of made-up places whose day
has two spots, a stop with notes and a time piece. Both engines' connection reads `unknown` (no `connection.type` on a desktop), so the run goes
there under Q-CN 1 (a); Wi-Fi is the unit tests'.
- The panel's line climbs to "4 of 4", with four requests to the stand-in whose `input`s are the four texts (the stop's with its notes).
- **A reload with annai's server gone** (as built: annai comes from a server of the test's own, stopped for the cut, as WebKit's offline mode
  also blocks what the service worker answers; the stand-in voice runs on with its speech route deleted, so a speech request that reaches it
  is refused and counted): the simulation passes a spot before the cut (its card, the clip plays, no request); after `waitForServiceWorker`
  (helpers.js:156), annai's server stopped and `page.reload()`, so its files come from the service worker and the voice's type loads from
  storage (the service worker serves an installed, switched-on plugin's files from its stored package: sw.js:509-510, :575-583), so the first voice can
  speak (config.js:577-580): Say it on each item plays the clip (a spy on `HTMLMediaElement.prototype.play`, added by `addInitScript`, sees a
  blob of the clip's size) and its status region stays empty, with no speech request; and the simulation passes a spot never passed before
  (a new activity after a reload holds 30 s, so the car stays near it): the "Prepared by Shiori" card, the clip plays, no request, the
  conversation's line "said aloud".
- A piece patched online: one request for its new text, the old file gone once no piece is left to make; the count back to "4 of 4".
- With the phone's own voice first: no request, no line, and the kept clips stay; with the provider's voice first again, only a piece
  written meanwhile is made, and a kept one plays from Say it with no request (as rebuilt, chief's C566).
- A Backup of the trip (the existing backups helpers) holds no `/offline/voice/` file.
- In each language, the line; under Q-CN 1, the pack panel's line on `unknown`.

Run with them: plan.spec.js, pack.spec.js (under Q-CN 1 a trip's pack now comes up to date by itself in these engines: a test that counted
on it waiting changes with the build), voice-parts.spec.js, voice-modes.spec.js, koe-voice.spec.js, live-koe.spec.js, backups.spec.js,
restore.spec.js, roundtrip.spec.js, plan-alternatives.spec.js, plan-moments.spec.js, l10n.spec.js, trace.spec.js.

## Real things (RULES #12)

**The real check, before merge** (short calls on free keys; the user's "prefer free ones for testing"): the OpenRouter test key and its free
voice, `fish-audio/s2.1-pro-free:free` (annai's description, checked), first in Speech out with its default voice and style, in the built app
in Playwright Chromium and WebKit on the build machine.
- **Pieces by hand:** a made-up day of three English pieces (a spot, a stop with notes, a time piece, 60 to 90 words each) and two Japanese
  pieces of about 250 characters: 5 making requests, then one piece edited: 1 more.
- **Pieces from her patches:** one Prepare this day per language on a made-up day, Shiori on the substitute model of part 4's real check
  (free Gemini keys, so her requests don't share OpenRouter's daily cap): the making requests counted against the pieces kept at its end (the
  re-makes after her patches: Call 2's cost), and how many of the day's pieces were kept when she said the day was prepared (draft 5's
  "mostly kept").
- **Measures:** bytes per clip and per second of speech (the clip's duration as decoded), bytes per character, its format; making time per
  clip (request to file written) against its limit, and for the day; the day's size worked out from those; that a kept clip plays after a
  reload with the network gone in the real app (Say it and the spot's circle; zero speech-out requests in the Trace) in Chromium, and in
  WebKit where it plays MP3 on this machine (if its build can't, say so: the phone check covers it).
- **Pass line for the time limit:** every making request ends, whole, in under half of one limit (the voice's wait plus the piece's
  estimated seconds; the request has it to its headers, plus an allowance for its upload, and again to its last byte), Japanese pieces included. A request past that sets the factor to twice the worst measured seconds of making per second of speech, and the
  check runs again.
- The free voice's requests are counted as they go and stop before 45 (the free 50 a day, less room for a retry); a Gemini voice only if the
  main session wants the uncompressed case measured (the free Gemini keys through scripts/realtime/keys.mjs, two pieces), else §6's
  arithmetic stands.

**The user's phone check, after release** (for "Your checks"): on the installed app, with a provider's voice first in Speech out, prepare a
day (or open one prepared): the trip's Offline pack panel says "N of N kept"; turn on airplane mode; in an item's details tap Say it: Shiori's
voice, not the phone's. A cold start: close annai, turn on airplane mode, open annai again and pass a spot (or a stop): its piece in her
voice. On a drive, pieces in her voice where there's no signal, and none late in a dead spot. Checks 4bf and 4as stay as they are. For the
deferred "A position from before the phone was locked can still count as where the traveller is now, after coming back" (its phone check of
the first position after unlocking), also: after a reload with GPS on, do positions keep coming with no tap? (Playwright's WebKit needed
the page to ask for one in the part 5 e2e test; an iPhone is unverified.)

The command: `npm run check`, then the e2e specs above with Playwright.

---

# Open questions: where each stands

Every question of the first draft is settled; the ones put to chief are answered (2026-12-07), each as recommended.

1. **Making where the phone can't say it's on Wi-Fi:** (a) the clips made on Wi-Fi where the phone says, on any connection where it can't,
   and the pack's own runs too: **answered, Q-CN 1: the user's U298** (§2.1, §2.6, draft 1).
2. **The unit:** (a) a clip per piece: the main session's call (2026-12-07), with the making call's own time limit (§2.3).
3. **Say it:** (a) what annai says there, from the clip: the main session's call (§4).
4. **Other places' pieces:** not kept, the main session's call: Q-CN 4's option (a), **answered: chief's C561**
   (draft 4).
5. **Free voices:** (a) kept with them too: **answered, Q-CN 6: chief's C563** (draft 6).
6. **Spend per day:** (b) not read: the main session's call (§6).
7. **Uncompressed voices:** (a) kept as they come: **answered, Q-CN 2: the user's U299** (draft 2).
8. **Where the traveller sees it:** (a) one line in the Offline pack panel: the main session's call (§5).

Q-CN 3 (end lines and reminders, draft 3), 5 (on screen with the trip open, draft 5) and 7 (a past trip, draft 7) are the first draft's
choices put to chief as limitations, answered: Q-CN 3 the user's U300, Q-CN 5 chief's C562, Q-CN 7 chief's C564, widened by chief's C566
(Q-CQ: the kept clips also stay while the phone's own voice is first).

# Calls to confirm

Each place this spec goes beyond the user's words, the draft, the earlier specs or the main session's calls:

1. **Its own run, `VoiceAhead`, with its own listeners** (§2.1): not a step in `#auto`, nor poked through the keeper; `PackKeeper` changes
   only for Q-CN 1. Fewer parts: no keeper option or calls, no shared timer.
2. **Every look comes 2 s after its event** through one timer, as the keeper's poke, and a look during a run looks again at its end, unless
   the run ended on a failure; a write under `/llm/` (Speech out changed: the roles, a model or a provider, as built) is a look too (§2.1).
3. **As built (the rebuild): any failure but the provider refusing the piece passes it over for that run only, never longer; two in a row
   end the run** (§2.1). The first draft, not built: a time-out skipped its piece as a refusal does, but only once a later piece in the same
   run was made. Both narrow the main session's call ("its own time limit" skips the piece): on the road with annai in front, a dead spot with the
   connection up times out every piece in turn, and skipping each until a restart would leave the day unkept once the link is back. Undo:
   skip at the first time-out.
4. **The making time limit is the voice's wait plus 1 s per estimated second of speech** (twice the repo's probe), settled by the real
   check's pass line; `synthesize` gains an optional `extraMs` (a module API's options object gains a field) (§2.3).
5. **Clips are written and deleted with no log entry, and their making is traced in the system's log** (as built, fix rounds 1 and 2), so
   there is no `forget` and a clip run leaves the trip as backed up as it was. (This spec first had one `forget` with `files` and `history`
   at the run's end and a clip run marking the trip changed since its last backup, as a pack download does: not built.)
6. **The run holds the screen through `during`** (watch-mem-next), so part 5 builds after that merge; Remove trip awaits the run's `stop()`
   (§2.1).
7. **As built (the rebuild and its fix round): two classes of failure, nothing retried or rested:** the piece's refusal skips it, any other
   failure passes it over for that run and a second in a row ends it; a failed plan read ends it with nothing deleted; a full phone deletes
   what that turn's reading doesn't name, then ends it quietly, as the pack's run by itself does (the first draft's reading of "today's
   storage-full card path") (§2.1). The first draft, not built: a failure ended the run, but for the piece's own refusal and time-out.
8. **Say it's section shows what Say it says** (a stop's piece, then its notes), so the text on the item's screen changes for stops with
   notes (§4).
9. **A kept clip's `Spoken` is one sentence;** `heard` is empty for Japanese and Chinese after a stop (§3).
10. **Kept from the first draft, unchanged by the check:** the key leaves out the language, the asked format and the refused style, and drops
    `stream` and `voices` (§2.2); the first voice's rests don't hold a kept clip back, and a clip that won't play goes to today's loop and
    isn't deleted (§3); only pieces from today on are kept, so Say it for a passed piece goes the network way (§2.2); `/offline/voice/` in the
    trip's scope, the archive leaving it and its history out (§2.4); `pieceSaid` shared with `planWatches`, nothing said changing (§2.2); the
    phone-voice option only as a conditional (§4). As built (fix round 1): clips have no history, so the archive leaves out only their files.
11. **New from the check's smaller points:** "today" in the item's own zone; the archive's seq from the unfiltered log; a stop's piece and
    notes are joined in the screens' language, so changing it re-makes those clips (§2.2, §2.4).
12. **Words change in approved entries:** C526's and limit (a)'s narrow; under Q-CN 1 (the user's U298), the pack's entries and README lines
    widen to "on an iPhone, on any connection" with their approvals kept (§7, "Entries part 5 changes"), C159's and C163's Approved lines
    quoting U298 for those clauses.
13. **The pack's line on `unknown` in four languages** (§5), from the existing translations; native re-reads before merge.
14. **Names:** `ahead.js`, `VoiceAhead`, `AHEAD_DIR`, `aheadKey`, `makeAhead`, `onItsOwn`, `extraMs` (§"Every place").

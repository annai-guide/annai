# Plan ahead, part 5: her voice made ahead

A builder's guide to part 5: a spoken clip of each prepared piece, in Koe's voice, made ahead and kept on the phone, and said from there.
Places in the examples are made up. Written 2026-12-07 from the code at main 659e5eb80 (bccfc949c differs only in docs/progress.md).

A file:line reference is a fact read in the code for this spec ("checked"); **(my reading)** marks an inference; a platform fact is
**(documented: the page)** or **(guess)**. "Part 1" is docs/superpowers/specs/2026-11-30-plan-ahead-design.md, "part 3" and "part 4" the
specs of 2026-12-01 and 2026-12-06, "the draft" and "the inventory" the design notes of 2026-11-29 the user answered (kept on the build
machine, not in the repo). Facts from the user's own voice setup are cited only as "measured on the user's setup (machine-only notes)".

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

- **A clip is the whole text annai says for one piece** (the agreed "a spoken clip per piece"), in the first voice of Settings → Models →
  Speech out when that is a provider's voice. Nothing is made when the phone's own voice is first (the default).
- **It is a file in the trip, `/offline/voice/<key>`,** where the key is a SHA-256 of the words, the voice and its settings. The file is the
  whole record: present means kept. No manifest, no field on the plan item, no job record.
- **The offline pack's keeper makes them.** Its look already comes when the plan changes, the trip opens, annai comes back on screen or the
  connection changes. With annai on screen and the trip's conversation open, on Wi-Fi (on an iPhone, which never says whether it is on
  Wi-Fi: on any connection), it makes the clips the trip's pieces from today on lack, one at a time, soonest first, then deletes the ones no
  piece names. It starts 2 seconds after a plan change, so a day is mostly kept while Shiori is still preparing it (my reading).
- **Playback changes in one place:** the utterance `Voice.say` begins plays the kept clip of its whole text first, from the phone, with no
  request; with none, or if it won't play, today's path at once. Every path that says a piece passes there (arriving, a spot's circle, a time,
  Live open, Say it). The kept clip of the first voice plays even while that voice rests after a hang.
- **Not in a backup, an export or a shared trip:** the archive leaves the folder and its history out (one place).
- **Item-end lines and reminders get no clips** (their words are made at the moment, or said by her online); **Say it** says what annai
  says there and plays the kept clip (Open question 3). The phone-voice option waits for the user's check 4bf.
- **What the traveller sees:** one line in the trip's Offline pack panel, "Shiori's voice for what she says at each stop: 12 of 14 kept on
  this phone, for when there's no connection."; otherwise only that pieces are said in her voice with no connection.
- **Size:** a day of 10 to 20 pieces is about 1.6 to 13 MB as MP3, 10 to 70 MB for a voice that sends only uncompressed audio (arithmetic,
  §6). **Spend:** the making requests are traced and counted in Spending as today's voice calls are; a run doesn't start while today's
  spend is past Spend per day.
- **The 10 s wait on a dead link** (C526) is gone for a piece whose voice is kept; the entry's words narrow (§7).

---

## 1. What the traveller sees

The evening before, at the inn, they tap Prepare this day for Fri, Apr 2. While Shiori writes the spots and pieces (Kestrel Bridge, Gull
Point, lunch at Cliffside Diner), annai, a couple of seconds after each piece is written, asks Koe's voice for it and keeps the clip. When she
says "Tomorrow is prepared", the trip's Offline pack panel reads "Shiori's voice for what she says at each stop: 14 of 14 kept on this phone,
for when there's no connection." Nothing asks them anything.

On the day, in the hills with no signal, annai says Kestrel Bridge's piece a kilometre before it in Koe's voice, as it would online, at once:
no request, no 10-second wait, no change to the phone's own voice. At Cliffside Diner, full, they swap in Harbour Grill (part 3); its piece
was kept too (Open question 4), so arriving there sounds the same.

In the afternoon, with a connection, Shiori patches Gull Point's piece (a road closed). The old clip no longer matches the words, so until the
new one is kept (a few seconds later, with a connection) Gull Point's piece goes the way it goes today; the old clip is deleted at the run's
end.

Before leaving, in an item's details, Say it plays the kept clip, so the preview is what annai will say there, in the voice it will say it in
(Open question 3).

---

## 2. The design

### 2.1 What makes clips, and when

The four candidates of the brief, weighed by RULES #1 and #2 (fewest parts and states), by what the traveller must do, and by a piece
rewritten on the day:

| Candidate | Checked | Verdict |
|---|---|---|
| (1) The offline pack's download | `downloadPack` fetches public data with `tracedFetch`, writes parts under `/offline/` and deletes whatever there it doesn't know (download.js:208, 491-492); its plan key holds only parts and names (pack/plan.js:154), so a rewritten piece starts no run; a trip with no pack never gets one by itself (keeper.js:261); its runs by itself need Wi-Fi (keeper.js:259), and **Safari has no `navigator.connection`, so on an iPhone `connectionOf` says `unknown` and the pack never runs by itself** (src/ui/platform.js:79-86, checked; documented: MDN browser-compat-data, api/Navigator.json `connection`: Safari `version_added: false`, iOS mirrors it; the panel already says "This browser doesn't tell annai when it is on Wi-Fi, so update it here.", ui/offline-pack.js:70) | as the maker: no. Folding clips into the download teaches its key, estimate, failure, stop and hourly-rest rules (keeper.js:110-119, 268) about a second kind of part, and still never runs on the user's phone. **Its look is reused** (below). |
| (2) The end of Prepare this day's turn | the job is the traveller's line, a turn like any (part 4 §2.1) | no: misses pieces from a typed "prepare tomorrow", her patches (replanning step 6), and Change it; a second trigger for one job. |
| (3) Any piece written | `ws.onChange` reaches the keeper for every plan file (keeper.js:215-229, `PLAN_FILE`) | **yes, through (1)'s look:** a plan change already schedules a look; part 5 makes it come in 2 s for clips (`POKE_MS`, keeper.js:30) as well as the pack's quiet minute. |
| (4) A general cache of the network voice by sentence, warmed ahead | the voice asks per sentence (speaker.js:331-345, 360-405) | no: see §2.2 (requests and free caps); and a cache of every line needs a rule for when its entries go, where a piece's clip goes with its piece. |

**So:** `PackKeeper` (src/core/pack/keeper.js) gets one more step in its look, `#auto` (keeper.js:256-276): **keep her voice** for the open
trip. Its gate is the keeper's own, with one difference:

- a trip's conversation is open (`agent.target`), annai is on screen (`visible()`);
- the connection is Wi-Fi, **or `unknown`** (an iPhone, a desktop Safari): not `cellular`, not `offline`. Where the phone can't say, it is made
  on whatever link annai has, as Shiori writing the pieces needed one (Open question 1: this changes the draft's "made on Wi-Fi" on the
  user's phone);
- no other voice run of this keeper is going (one field, `#voice`, below);
- not past Spend per day (§6).

The step is not awaited and keeps its own slot, so it runs beside a pack download (different hosts; the traveller's Download, Stop and the
pack's hour of rest stay exactly as they are). It is called at every look that passes the gate, and the plan change's look comes in
`POKE_MS` (2 s): `#changed` (keeper.js:215-229) schedules `#schedule(POKE_MS)` beside `#planChanged`, and `#auto` already reschedules the
pack's own part for when the quiet minute is over (keeper.js:271-272, checked), so the pack's timing doesn't change (my reading; a unit test
pins it).

**One run** (`keepClips`, a new module src/core/voice/kept.js, given to the keeper by main.js):

1. Read what is wanted (§2.2): the trip's pieces from today on, as texts and keys under the first voice; none when the first voice is the
   phone's own.
2. Take the first wanted key whose file is missing (`ws.list(scope, CLIP_DIR)`); none left: go to 5.
3. Before each clip, check the gate again (the trip still open, on screen, the link, Spend per day); a check that fails ends the run, and what
   was kept stays. Make the clip (`Voice.makeClip`, §2.3) and write it (`ws.write(scope, CLIP_DIR + key, bytes, { author: 'system', type })`).
   The keeper tells its listeners (`#emit`), so an open panel draws the count again.
4. Go back to 1: the plan is read again before each clip, so a piece written or patched during the run is found without a list kept in
   memory (a few plan files and one SHA-256 per piece: cheap, my reading).
5. At the run's end, however it ended: delete every file under `CLIP_DIR` whose name is no wanted key, then forget the folder's history in
   one call, as the pack does (`forget(store, scope, { history: (p) => p.startsWith(CLIP_DIR) })`, download.js:197, checked), so a deleted
   clip's bytes are freed; a failure here is let go (the next run does it).

**A failure ends the run** (the voice refused, timed out, a full phone): nothing is retried inside it and nothing rests (the making path
benches no voice, §2.3); the next look tries again. Looks come from events (a plan change, the trip opened, annai shown again, the connection
changing) and from the pack's own rescheduled looks (its quiet minute, its hour of rest: keeper.js:268-272), never from a timer of the
voice's own, and the run's end asks for none, so a failing voice costs one failed request per look, not a loop (my reading; a unit test pins
that a failed run schedules nothing). A full phone ends the run quietly, as the pack's own run by itself
does (keeper.js:252, `.catch(() => {})`): the card comes when a write of the traveller's own needs the room, and the panel's count shows what
isn't kept (Calls to confirm).

**No Stop of its own.** The panel's Stop stays the pack's. A run ends by itself when annai leaves the screen or the trip, or the link goes; it
is short (a day is 10 to 20 requests). Calls to confirm.

### 2.2 The unit and the key

**The unit is a piece: the whole text annai says there,** one request and one file per piece. Why not a sentence (the brief's candidate),
though today's path asks per sentence:

| | A clip per piece (chosen) | A clip per sentence |
|---|---|---|
| Requests | 1 a piece: 10 to 20 a day | about 5 a piece (the skill asks four or five sentences, part 1 §8.2): 50 to 100 a day |
| Free voices' caps | OpenRouter's free voices: 20 requests a minute, and 50 a day below 10 credits bought (documented: openrouter.ai/docs/api-reference/limits; annai's own description says the same and that its free voice "uses one of the free requests a day for each sentence it says", plugins-official/provider-openrouter/annai-plugin.json:28, checked). That free voice is first in OpenRouter's recommended Speech out (same file, `roles.recommended`, checked) | a day's sentences pass 50: keeping one day can spend the day's free requests, and her live voice on that day falls to the next voice |
| A piece edited | made again whole (one request) | its unchanged sentences stay kept; only edits made with no connection before going offline gain from this |
| An arrival's notes | in the text, so in the clip | made as sentences too |
| Playback | one new branch: the whole text, one clip (§3) | fits the per-sentence step with no new branch |
| Sound | one take of the whole piece (my reading: as natural or more than five takes) | exactly today's per-sentence takes |

The request count decides it, with the agreed words ("a clip per piece") and fewer files. Open question 2.

**The text** is exactly what annai passes to `voice.say` for the piece: `Agent.remind` says `card.body` (loop.js:2217), which is
`plainReminder(kept)` (loop.js:2213; for a prepared reminder `plainWords(text)`, plan-watches.js:327) blanked of keys by
`shownWithoutSecrets(store, …, { own: true })` (loop.js:2215, 740-742; net.js:127). The watch's text is the piece, or for an arrival the piece
then the item's notes (`sentences(piece, notes)`, plan-watches.js:200; the spot's and the placeless item's are the piece alone, :165, :217,
checked). So:

- **One helper, `pieceSaid(item, { fallbackTz })`** in src/core/plan.js beside `pieceOf` and `pieceMoment`: the words annai says for an item's
  piece by itself, '' for none (an arrival's: the piece, then its notes; else the piece). `planWatches`' `addPiece` takes its words from it
  (no change in what is said), and so do the maker and Say it (Open question 3). One answer, so the key the maker writes is the key the voice
  looks up (RULES #10).
- The maker sends the voice `shownWithoutSecrets(store, plainWords(pieceSaid(item)), { own: true })`: the same words today's path sends, so a
  key that somehow got into a piece never goes to the voice unblanked (today it can't either).

**Which pieces ("wanted"):** every plan item of the trip with a piece and a moment (`pieceMoment` not null: only those are said by themselves,
plan.js:143-149) whose start's day, in its own zone, is today or later (`dayIn`, src/core/time.js:109), soonest first; then each other place
of those items that carries a piece (part 3), as that item would read after the swap (`swapped(item, k)`, plan.js:217, pure; then
`pieceSaid`), soonest first (Open question 4). A piece of a past day is not wanted, so its clip goes at the next run (bounded storage).

**The key:** `clipKey` = `sha256Hex(JSON.stringify([CLIP_FORMAT, voiceId, providerModelId, sound, text]))` (`sha256Hex`, src/core/hash.js,
already imported by voice.js:21), where

- `CLIP_FORMAT = 1`: bumped with any change to how a clip is made or what it holds, so every old clip stops matching and goes at the next run
  (LESSONS.md: "Bump a cache's format version with every change, and never teach the reader old caches"; a clip is a cache annai can make
  again, never someone's only copy);
- `voiceId`: annai's model id of the voice (`cfg.models` key); `providerModelId`: its `providerId` (`modelOf`), so a record pointed at another
  model is another voice;
- `sound`: the voice's tunables as its calls get them (`tunablesOf`, voice.js:47-51), less `stream` (how it travels: Gemini's is on by
  default) and `voices` (a list to choose from, refreshed from the provider), keys sorted. Any other change (voice, style, speed, quality)
  makes new clips; a spurious one costs a re-make, never a wrong voice;
- `text`: the words above.

Not in it: the language (no voice API annai calls takes one: speech.js:31-32, checked; a multilingual voice follows the text), the format
the phone asked for (it changes at run time: voice.js:476-479; the file's own `type` says what it is), and whether a server refused the style
(`unstyled`, voice.js:472-475: the clip made so is what that server gives).

**When the traveller's first voice changes after clips were made:** no key matches, so pieces go today's way until the next run keeps them in
the new voice and deletes the old ones. Nothing is migrated.

### 2.3 Which voice

**Koe's voice is the first entry of the speech-out list that can speak, rests ignored:** `speechOutEntries(cfg, { types, until: () => 0,
now, browser })[0]` (speaker.js:39-52, checked: the list's order, `browser-voice` only where the browser has a voice, a provider's voice only
where its ability and type run; `until` is the rest, which this reading ignores). A new `Voice.firstVoice()` gives it, for the maker and the
lookup alike. When it is the phone's own (`kind: 'browser'`), nothing is made and nothing is looked up. (src/core/voice/resolve.js, which the
brief names, is the speech-in list's, checked: resolve.js:7-12.)

That is also how today's path picks a voice, minus the rest: the phone's own voice is first by default (`SPEECH_DEFAULTS`, config.js:83),
and a provider's voice comes ahead of it only when added by hand or by "Use the recommended models" (providers.js:80-81, checked). So
part 5 does nothing for a traveller who never put a provider's voice first.

**Making:** `Voice.makeClip(text, { scope })` = today's `#clip` (voice.js:462-482) for `firstVoice()`, with two differences: it never asks for a
stream (today a stream is asked only once a tap unlocked sound, :465; here never), and it is traced in the trip (`scope`, so the request
shows in the trip's Trace and Spending per conversation; today `this.scope`). Everything else is today's: the smallest format the phone plays
(`pickOut`, `plays()`), the MP3-then-WAV retry for a voice that refuses its format, the retry without a style. It benches nothing (§2.1).

**A streamed voice, or one that sends only uncompressed audio:**

- Gemini's voice (`gemini-speech`): asked whole, it answers 16-bit PCM at 24 kHz, or μ-law at 8 kHz decoded to 16-bit PCM, as WAV
  (plugins-official/gemini-api/speech.js:143, 228-259, checked): 48 KB or 16 KB a second of speech (arithmetic). Its first-in-list voices
  are Gemini's recommended Speech out (provider-gemini's `roles.recommended`, checked).
- An OpenAI-compatible voice with its Stream switch on asks for raw PCM even when the caller plays it whole, and gets it wrapped as WAV
  (`asksPcm`: `t.stream !== false`, speech-openai/index.js:68-69, 227, 241-244, checked): 5.5 times an MP3's data at 44.1 kHz (that file's
  own comment). So the making call says it is whole: `llm.synthesize({ …, whole: true })`, and `speechCall` sets `spec.tunables.stream =
  false` for it, as it sets `styled = false` for an unstyled one (speech.js:45, checked): one line, and such a voice is kept as MP3.
  HeyGen's and Gemini's voices through OpenRouter send only PCM whatever is asked (`pcmOnly`, same lines; the provider's note,
  annai-plugin.json, checked): kept as WAV, 24 kHz 48 KB/s, 44.1 kHz 88.2 KB/s (arithmetic, as the file's comment gives 384 and 705.6
  kbit/s).
- **Kept as they come, no encoder** (Open question 7). annai has an encoder (WebCodecs `AudioEncoder`, src/plugins/voice-browser/index.js:12-63,
  591-617, checked), and Safari 26 added `AudioEncoder` (documented: webkit.org/blog/17333, "Safari 26.0 expands support for WebCodecs API by
  adding AudioEncoder and AudioDecoder"; the codecs and rates it takes are not listed there). Whether annai's encoder makes Opus or AAC from
  24 kHz on an iPhone is not known: annai encodes at 16 kHz and its device checklist warns that Safari may take those codecs only at 48 kHz
  (docs/testing/device-checklist-koe.md:46-48, unchecked on a phone). Re-encoding would add a decode, a resample and a failure path for voices
  that aren't the user's (their voice returns a whole compressed clip: measured on the user's setup, machine-only notes). Known-limitation
  draft 3.

### 2.4 Where the bytes live, and what forgets them

**`CLIP_DIR = '/offline/voice/'` in the trip's scope,** one file per key, its `type` the clip's media type (`WriteOptions.type`,
workspace.js:20). Why there:

- It is the trip's own storage, which the workspace already gives binary files (workspace.js:112-120, 362-363) and which a trip's removal frees
  (Spec §4.9, main spec line 84): **deleted with the trip** at no cost.
- Under `/offline/`, every place that already keeps annai's offline data away from the traveller's files keeps clips away too, with no change:
  Shiori's files tools refuse to write there and leave it out of `list` (src/plugins/files/index.js:47, 107, checked), the trip's Files screen
  and `read_trip` leave it out (src/ui/screens/trip.js:33, src/core/agent/trip-tools.js:306, checked), and the pack's end forgets its history
  (download.js:197).
- **Two places change.** The pack's download deletes whatever under `/offline/` it doesn't know (`have`, download.js:208; `gone`, :491): its
  listing leaves `CLIP_DIR` out, so a pack download never touches a clip. And the archive (below).

**Never in a Backup, an export or a shared trip.** Every Backup, Share and export is built by `buildArchive` (backup.js:338 calls
`exportArchive`, checked), which today takes every file of a trip (archive.js:227-231: only memory, watches without places and photos are
left out) and, with history, every log entry and the blobs they name (:215, 278). It leaves out, in one place, files under `CLIP_DIR` and the
`file.write` / `file.delete` entries whose `data.path` is under it (written between a clip and its run's forget). Because neither is read,
a clip run during an export never makes it "list again" or fail (the one-moment rule, Spec §12.2; my reading of :217-231). Derived content,
rebuilt on another device by that device's own keeper. (The offline pack itself does travel in Backups today, docs/limitations.md:1649-1655;
part 5 doesn't change that.)

**What forgets a clip:**

| When | How |
|---|---|
| its piece is rewritten or removed, its item moved to a past day, its day passed | the next run doesn't want its key and deletes it (§2.1 step 5) |
| the first voice, or its settings, change | the same: every key changes |
| `CLIP_FORMAT` is bumped by a later release | the same |
| the trip is removed | its files go with it (Spec §4.9) |
| a deleted clip's bytes | freed by the run's own forget, and by the pack's at its end (download.js:197) |
| a trip that is never opened again | keeps the clips of its last prepared days (known-limitation draft 5) |

**A full phone:** a refused write is `StorageFullError` (types.js:60-63, checked); the run ends there, quietly, as the pack's by-itself run
(§2.1). On an iPhone the origin may use up to 60% of the disk, and a Home Screen app the same; an origin is evicted under pressure, least
recently used first, unless `storage.persist()` is granted, which annai asks for (documented: webkit.org/blog/14403, per the inventory §3.4;
annai's ask, src/ui/platform.js:14-26, per the inventory). A day's clips are far below that quota (§6); a phone that is simply full is the
storage card's case, as today.

### 2.5 New state, and why it can't be avoided

- **The clip files.** They are the goal ("download what shiori will say"). The file is its own record: present means kept, its name its key.
  No manifest, no index, no field on the plan item, nothing to keep in step.
- **`#voice` in the keeper:** the running run, so two looks never start two runs. Memory only; a reload has none, and the next look finds what
  is missing.

Nothing else: no stored job, no "stopped" mark, no per-trip progress (the panel's count is read from the plan and the folder, §5).

---

## 3. Playback

**The one place:** an utterance (`Utterance`, src/core/voice/speaker.js:242) begun with a kept clip plays that clip for its whole text before
its sentence loop. `Voice.say(text, { test, trip })` (voice.js:439-443, today `say(text, o)` with `o.test` only) starts the lookup at once
(`#kept(text, trip)`: `firstVoice()`, `clipKey`, `ws.read(trip, CLIP_DIR + key)`, null when any of it is missing or fails) and passes the
promise to `Speaker.begin({ reply, test, kept })` (speaker.js:206), which hands it to the `Utterance`. So the clip waits its turn in the
speaker's queue like any line (`#last`, speaker.js:215).

In `Utterance.#run` (speaker.js:324), before the loop over sentences:

- No `kept`, or it resolves null: today's loop, unchanged.
- A clip: the session type as today (`playback`, mapped to `ambient` with Keep my music playing on; not under an open microphone:
  speaker.js:335, voice.js:219-221), then `platform.player.play(clip, { signal, onLevel })` (the one `<audio>` player:
  voice-browser/index.js:328, its `play`). The voice that spoke is the first voice's name.
  - It ends: `Spoken` says every sentence was said.
  - The traveller stops it (a tap): `cut` is where it stopped, `wordStart(text, fraction)` (speaker.js:55) placed into the sentence it falls
    in, so `heard` reads as for today's path.
  - `NotAllowedError` (the page may not play sound): as today, `onBlocked` and `failed: 'blocked'` (speaker.js:389-392).
  - Any other failure (a file that won't decode): **today's loop at once, from the first sentence**, with nothing benched. The clip isn't
    deleted (Calls to confirm: it can only come from a codec this phone said it plays).
- A test utterance (Settings' Test) passes no `kept`.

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
| Say it in an item's details | its clip, when Open question 3 says what annai says there (else: a stop with notes has no matching clip) |
| Live open (Koe · Realtime) | the same as today but for the clip: annai cuts her turn and says the piece through `voice.say` (part 1 §6.2), so the clip plays there, and the live session holds back while annai's voice speaks as today: it asks `voice.speaker.speaking`, which counts the kept clip's utterance (koe/live.js:441-443, checked) |
| Keep my music playing on | the clip plays as `ambient`: over the traveller's music at full volume, not lowered, silent in silent mode (Spec §10.1; inventory §5(b), documented from WebKit's source) |
| Keep my music playing off | as `playback`: it pauses their music, which doesn't come back by itself: **the user's report of 2026-11-21, unchanged by clips** (the inventory §5(b): WebKit sets the session inactive without the "notify others" option, documented from its source) |
| Before the first tap in annai | unchanged: a prepared piece is said only with `voice.unlocked` (loop.js:2208); the card alone, silent (Q-BF 3) |
| Voice off | unchanged: nothing said |
| The first voice resting after a hang | **the clip plays**: the lookup ignores rests (§2.3), where today's path would go to the phone's own voice for 3 minutes |
| No connection, or a link that reads online but doesn't answer | the clip plays at once; with none, today's path (§7) |

No music is built in, and nothing here touches the audio session's types (the user's "Text, then clips (Recommended)").

---

## 4. Item-end lines, reminders, Say it, the phone-voice option

**Item-end lines: no clips.** annai's line at an item's end is made as it fires from where the traveller is: the distance to the next stop
from the fix, the minutes, and the time to leave (`endWords`, plan-watches.js:540-584, checked: `meters(fix, next.place)`, `trip(km, …)`,
`next.by - …`). Only its first two sentences ("…: its planned time is over.", "Next on the plan: … at …") are known ahead. A clip would need
sentence keys (§2.2) and would switch voice mid-line on a dead link. Offline the phone's voice says it, as today; on a dead link C526's wait
stays for it (§7). Adds, if wanted later: per-sentence clips for the two known sentences.

**Reminders: no clips.** Online, Shiori's own reminders wake her and she says her own words (live.js:1724, per part 1 §5); the plan's own
(leave, late, coming-up) are made from the plan and the fix at the moment (plan-watches.js). A kept fallback would play only offline or on a
dead link, from a watch file (`/watches/`, a second source for the maker), and most would never be used. Adds, if wanted later: the maker
reads each watch's fallback beside the pieces; no playback change (the same lookup). Revisit when a drive's trace shows many reminders said in
the phone's voice for lack of a connection.

**Say it** (src/ui/screens/item.js:86-110, checked: today `ctx.voice.say(pieceWords(item))`): recommended to say `pieceSaid` (what annai says
there: a stop's piece, then its notes), blanked as the maker's, with `{ trip }`, so the preview is the real thing and plays the kept clip,
offline too; it also lets the traveller check a day's voice in airplane mode (Open question 3; part 1's Say it, piece only, was the main
session's call, not the user's). The section's text above it stays the piece in full.

**The phone-voice option: not built now; spec'd only as what changes if check 4bf says yes** (the phone's own voice lowers the music and lets it
come back, as one WebKit bug report says for iOS 17: documented, bugs.webkit.org/show_bug.cgi?id=278598, one reporter; unchecked on the user's
iOS). Then: one switch under Keep my music playing in Settings → Voice, shown only with it on, "Say what Shiori prepared in the phone's own
voice, so your music is lowered and comes back" (words to settle then); on, `Agent.remind` passes `{ phone: true }` for a prepared reminder,
and the utterance uses the phone's own voice only (no kept clip, no provider's voice). Clips stay made: the switch off, or the music switch
off, they play again. If 4bf says no, nothing. The build doesn't wait for it.

---

## 5. On the screens, and the words in four languages

**One line in the trip's Offline pack panel** (`packPanel`, src/ui/offline-pack.js:80-115), after the pack's own lines, read from
`keeper.voiceStatus(trip)` → `{ kept, total } | null`: the trip's own pieces from today on (§2.2, other places' pieces not counted) and how many
of their keys have a file. Null, and no line, when the first voice is the phone's own or no piece is ahead. The panel already draws again on
the keeper's `onChange` (offline-pack.js:104-111), which the run tells after each clip, so the count climbs while it is open. No progress line,
no button, no failure text (the Trace shows each making request and its error: speech.js:79-84). The Itinerary's pack line is unchanged
(Open question 8).

| | The line |
|---|---|
| en | Shiori's voice for what she says at each stop: {0} of {1} kept on this phone, for when there's no connection. |
| ja | オフラインでも使えるように、各立ち寄り先での案内を{1}件中{0}件、Shioriの声でこの端末に保存しています。 |
| zh-Hans | 供没有网络时使用：每一站的讲解，已用 Shiori 的声音在这部手机上保存了 {0}/{1} 段。 |
| zh-Hant | 供沒有網路時使用：每一站的導覽，已用 Shiori 的聲音在這支手機上儲存了 {0}/{1} 段。 |

Why these words: a piece is "what she says at each stop" in part 4's line and 各立ち寄り先での案内 / 每一站的讲解 / 每一站的導覽 in its
translations (l10n/*.tsv, fg3aku, checked); "for when there's no connection" opens the pack panel's own line (1mpvke9:
オフラインでも使えるように / 供没有网络时使用 / 供沒有網路時使用); 声 / 声音 / 聲音 is the glossary's voice (glossary.tsv:72); この端末 is
ja-style's "this phone", 这部手机 / 這支手機 the zh files' (voice.js's lines, checked); 件 counts items (ja-style rule 6), 段 a spoken passage
(zh-style rule 6 leaves it open; my reading). `{0}` = kept, `{1}` = total (`num()`); no plural forms. Each a native speaker's re-read before
merge, as the l10n check asks.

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
| MP3 | 8 to 16 KB/s: 1.6 to 12.8 MB a day | 64 to 128 kbit/s; 128 is the nominal MP3 rate annai's own speech type compares against (speech-openai/index.js, the stream switch's comment, checked); providers don't publish theirs (guess: within this range). The real check measures one |
| Opus | 3 to 4 KB/s: 0.6 to 3.2 MB a day | 24 to 32 kbit/s (annai's own Opus encoder runs at 24 kbit/s, voice-browser/index.js:13, checked; a provider's Opus is unpublished: guess) |
| uncompressed (Gemini's full quality, PCM-only voices) | 48 to 88 KB/s: 10 to 70 MB a day | 16-bit mono at 24 or 44.1 kHz (arithmetic); Gemini's phone quality 16 KB/s, 3.2 to 12.8 MB a day (μ-law 8 kHz kept as 16-bit WAV) |
| days kept | from today on, every prepared day | the goal: kept before going "out in the wild"; a passed day frees its clips at the next run |
| a phone's room | far below the quota | up to 60% of the disk for the origin (documented, webkit.org/blog/14403, per the inventory) |
| requests | 1 a piece, one at a time | §2.2; one at a time as the pack (download.js:61, "no service is asked twice at once"), under a free voice's 20 a minute when a piece takes 3 s or more to make (my reading); the real check measures the making time and says whether more at once is worth it |
| a request's wait | the voice's own, 10 s unless set | today's "Wait for the voice" (service.js:229, checked): no number of part 5's |
| the start after a plan change | 2 s | the keeper's `POKE_MS` (keeper.js:30), so pieces are kept while she still works and the screen is held on for her turn (part 4, U272); a piece patched again in that time costs one more request (my reading) |
| caps | none on clips, bytes or a run | no cap until a real need (RULES #11); a run is bounded by the pieces wanted |

**Spend.** The making requests go through `llm.synthesize` → `speechCall`, which prices each by its characters and traces it as a
`net.request` with its `cost` (speech.js:103, 79-84; service.js:693-695, checked) in the trip (§2.3). Settings → Models → Spending sums every
scope's priced `net.request` (budgets.js:66-90, checked), so they count as today's voice calls do, and the trip's own cost shows them.
Arithmetic from the prices annai's descriptions list, for 3,600 to 10,800 characters a day (10 to 20 pieces of 60 to 90 words, about 6
characters a word with spaces; my estimate): gpt-4o-mini-tts at $18 per million characters (OpenAI's estimate, provider-openai's note)
$0.06 to $0.19; tts-1-hd at $30: $0.11 to $0.32; Grok's voice at $0.62: under a cent; OpenRouter's free voice $0 (annai-plugin.json, checked).
An edit costs one piece again.

**Spend per day.** Today it stops Shiori's turns and live talk (loop.js:2640, koe/live.js:2265-2266), not a voice said live: nothing else
reads it (checked by search). A clip run is work annai does by itself with nobody listening, so it doesn't start a clip while today's spend
is at or past Spend per day, read as Koe live reads it (`budgets()`, `spentToday`, `budgetStop`), when one is set (Open question 6). No card:
the next run after midnight goes on.

**Free voices' caps.** One request a piece (§2.2) keeps a day well under 50; preparing several days at once on a free voice below 10 credits
can reach it: the run ends at the refusal, and the free voice's live use that day falls to the next voice in Speech out (OpenRouter's free
models share the cap, documented). Known-limitation draft 4; Open question 5.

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
  once in that voice, with no request, also while the voice rests. The wait is Speech out's "Wait for the voice" (10 s unless set).
- **Why:** in the user's trace such hangs are rare and a long sentence's real answer takes several seconds, so a shorter wait would cut
  healthy answers and put the phone's lesser voice on for 3 minutes; a prepared piece's voice kept on the phone makes no voice request at all.
- **Revisit when:** a drive's trace shows more voice requests ending at the limit, or the user reports a late piece.
- **Approved:** 2026-12-06, chief's decision C526 (not the user's words), Q-CF option (a); undo: "shorten the wait for the first words". It
  bears on the user's points 1 and 4 (2026-11-29, spotty internet).

**README** (line 71, checked): "…a spoken line (a prepared piece whose voice isn't kept on the phone yet, a reminder, her words) can start
about 10 s late…".

---

# Known-limitation drafts

For the main session to ask about; none is written until the user or chief agrees (RULES, "Known limitations"). Each also gets a README line
if agreed. Drafts 1 to 4 follow the recommended answers of the open questions; another answer drops or changes them.

### 1. Her voice for a prepared day is kept only while annai is on screen with that trip open
- **Kind:** known limitation.
- **What the traveller sees:** annai keeps Shiori's voice for each prepared piece by itself, but only while annai is on the phone's screen with
  that trip's conversation open and a connection (on an Android phone, Wi-Fi). Locked, with another app in front, or in another conversation,
  it waits, and goes on the next time annai is on screen with the trip open. The trip's Offline pack panel says how many are kept. A piece
  without its kept voice is said as today: in the provider's voice online, in the phone's own voice offline where it speaks, else on its card.
- **Why:** a web page does no work in the background on an iPhone (the entry "With another app in front, annai only sends its time reminders,
  as notifications"); pieces are kept from 2 s after they are written, while Shiori's turn holds the screen on, so a day prepared by Prepare
  this day is mostly kept by the time she is done (my reading; the real check measures the making time).
- **Revisit when:** a drive shows pieces said in the phone's voice because their voice wasn't kept, or WebKit lets an installed web app work in
  the background.

### 2. On an iPhone, her voice is kept over mobile data too
- **Kind:** known limitation.
- **What the traveller sees:** on an iPhone, annai keeps her voice for prepared pieces on whatever connection it has, mobile data included:
  about 0.2 to 0.6 MB a piece as MP3 (a few MB for a day), and again for a piece rewritten on the road. On an Android phone it waits for Wi-Fi.
- **Why:** Safari doesn't tell a web page whether it is on Wi-Fi (documented: MDN browser-compat-data, `Navigator.connection`, Safari
  unsupported), so "only on Wi-Fi" would mean never by itself on an iPhone. Shiori needed a connection to write the pieces, and her requests
  that wrote them cost more data than their voice (my reading).
- **Revisit when:** Safari gains `navigator.connection`, or a traveller reports mobile data spent this way.

### 3. With a voice that sends uncompressed audio first, a day's kept voice is about 10 to 70 MB
- **Kind:** known limitation.
- **What the traveller sees:** with Gemini's voice (its recommended Speech out) or another voice that sends only uncompressed audio first in
  Speech out, each kept piece is kept as it came: about 1 to 3.5 MB a piece at full quality (about a third at Gemini's phone quality), so a
  day takes about 10 to 70 MB of the phone's room. A compressed voice (MP3) takes a third to a tenth of that.
- **Why:** turning it into a compressed file on the phone needs annai's encoder at the voice's rate, which isn't known to work on an iPhone
  (annai encodes at 16 kHz; Safari may take 48 kHz only), and adds a failure path for voices that aren't the usual choice.
- **Revisit when:** a phone runs short of room with such a voice, or the encoder is shown to make Opus or AAC at 24 kHz on an iPhone.

### 4. With a free voice capped per day, keeping several days can use that day's free requests
- **Kind:** known limitation.
- **What the traveller sees:** with a free voice first in Speech out whose provider caps free requests a day (OpenRouter's free voices: 50 a day
  until 10 credits have been bought), keeping several prepared days at once can reach the cap: the rest is kept on a later day, and the free
  voice's own speaking that day falls to the next voice in Speech out (or the phone's own). Where Shiori herself runs on that provider's free
  models, which share its 20 requests a minute, a piece kept while she prepares the day can take one of hers (she waits and goes on, as for any
  rate limit: my reading of chat's retry rule, not measured).
- **Why:** each piece is one request (the fewest a kept piece can take); the cap is the provider's.
- **Revisit when:** a traveller on a free voice reports her voice changing after preparing days.

### 5. A past trip never opened again keeps the voice kept for its last prepared days
- **Kind:** known limitation.
- **What the traveller sees:** nothing on screen. A trip's kept voice for days that have passed goes the next time that trip is open with a
  connection; a trip never opened again keeps it (a few MB a day) until the trip is removed. It is never in a Backup.
- **Why:** the clean-up runs with the trip's own look, as the offline pack's does (the approved entry "A past trip whose pack is never
  downloaded again keeps its older pack copies", C155); a sweep over every trip at each start would read every trip's plan for a small amount.
- **Revisit when:** a phone runs short with past trips kept.

**Entries part 5 changes** (words for the main session, with the merge):

- C526's entry: §7 above.
- Part 1's limit (a), "A prepared piece is said only while annai is on screen…" (docs/limitations.md:422-428), its last sentence becomes:
  "With no connection, a piece is said in Shiori's voice when that is kept on the phone (plan ahead's part 5), else in the phone's own voice
  where it speaks offline, else shown on its card alone." (Its approved field stays: the user's "Text, then clips (Recommended)" covers it.)
- "With no connection, an item's end gets annai's own line…" (docs/limitations.md:559-564): unchanged; part 5 gives end lines no clips (§4).

---

# Every place the change must reach

**Stored data and its readers**
- src/core/voice/kept.js (new): `CLIP_DIR`, `CLIP_FORMAT`, `wantedClips({ ws, store, voice, scope, now })` (§2.2: the trip's pieces from today
  on, then their other places', each `{ text, key, path, own }`), `keepClips({ ws, store, voice, scope, gate, budgets, onKept })` (§2.1's run,
  ending with the delete and the forget), `voiceStatus` (§5's counts).
- src/core/plan.js: `pieceSaid(item, { fallbackTz })` (§2.2).
- src/core/live/plan-watches.js: `addPiece` takes its words from `pieceSaid` (:160, 165, 200, 217); nothing said changes.
- src/core/voice/voice.js: `firstVoice()`; `clipKey(id, text)`; `makeClip(text, { scope })` (today's `#clip`, never streamed, `whole`,
  traced in `scope`); `say(text, { test, trip })` with the lookup `#kept(text, trip)`.
- src/core/llm/service.js `synthesize` and src/core/llm/speech.js `speechCall`: the `whole` option (`spec.tunables.stream = false`, beside
  :45's `styled`), so a voice with its Stream switch on answers in its compressed format (§2.3).
- src/core/voice/speaker.js: `Speaker.begin({ reply, test, kept })`; `Utterance` takes `kept` and plays it before its loop (§3); `Spoken`
  unchanged.
- src/core/agent/loop.js: `remind` passes `{ trip: scope }` to `voice.say` for a prepared reminder (:2217).
- src/core/pack/keeper.js: options `voice` and `budgets`; `#voice` (the run); in `#auto`, the voice step before the pack's part, its gate
  Wi-Fi or `unknown`; `#changed` schedules a look in `POKE_MS` for a plan file too; `voiceStatus(scope)`; the run's end schedules nothing;
  `dispose` lets a run end at its next check.
- src/core/pack/download.js: `have` (:208) leaves `CLIP_DIR` out, so `gone` (:491) never deletes a clip.
- src/core/archive.js: `buildArchive` leaves out files under `CLIP_DIR` (:227) and the `file.write` / `file.delete` entries whose path is under
  it (:215), so their blobs aren't carried (:278).
- src/app/main.js: `PackKeeper` (:208) gets `voice` and `budgets` (the agent's settings' budgets, as Koe live's `c.budgets`).

**Screens**
- src/ui/offline-pack.js: the panel's voice line (§5).
- src/ui/screens/item.js: Say it says `pieceSaid`'s blanked words with `{ trip }` (Open question 3).

**Unchanged, checked:** the files tool (refuses and hides `/offline/`), trip.js's Files and trip-tools (leave `/offline/` out), `loadPack`
(reads only its manifest's files), the pack's status (`have` with extra paths changes nothing), the plan item schema, Live, the relay,
transcripts, the Trace.

**Words:** the panel's line in English and l10n/ja.json, zh-Hans.json, zh-Hant.json (and their .tsv rows with a note); the strings check
passes. `npm run stamp` after the src change.

**Docs**
- The main spec: §10.1 (a prepared piece's kept voice, played before the voice list; the first voice's rests don't hold it back), §11.5 (the
  keeper keeps her voice for the open trip's pieces: when, where, what forgets it), §12.2 (the kept voice is never exported), §4.9 (it keeps
  no history, as the pack).
- Part 1's spec, "Part 5" paragraph: a pointer to this spec.
- README: the Itinerary section, one line ("With a provider's voice first in Speech out, annai keeps Shiori's voice for each prepared piece on
  the phone, while annai is on screen with the trip open, so it is said in her voice with no connection; the trip's Offline pack panel says
  how many are kept."); line 71's words (§7); a line for each limitation agreed.
- docs/limitations.md: §7's words, limit (a)'s sentence, the drafts agreed (the main session).
- docs/progress.md: part 5's row; "Your checks": the phone check below (the main session).

---

# Tests

## Unit (test/unit)

- **voice-kept.test.js (new):** `clipKey`: the same inputs give the same key; another text, voice, provider model, style, speed or quality
  gives another; `stream`, `voices` and the asked format don't change it. `wantedClips`: one per piece with a moment from today on, soonest
  first; none for a past day, an untimed or all-day item, an item with no piece; an arrival's text is the piece then its notes, a spot's and a
  time piece's the piece alone; other places' pieces after the items' own, as `swapped` reads them; none when the first voice is the phone's
  own, or none can speak; a resting first voice still counts. `keepClips`: makes only the missing, one at a time, soonest first, writing
  `CLIP_DIR + key` with the clip's type; finds a piece written during the run; deletes a file no wanted key names and forgets its history;
  ends at a failure (and benches nothing, schedules nothing); ends when the gate fails between clips (hidden, the trip changed, the link
  `cellular` or `offline`); doesn't start past Spend per day; a full phone ends it without a throw.
- **The same text both ways:** for a stop with notes, a spot and a time piece, the text `keepClips` sends the voice equals what `Agent.remind`
  passes to `voice.say` (agent kit with a fake voice), a piece holding a stored key included (both blanked).
- **voice-speaker.test.js:** an utterance with a kept clip plays it through `player.play` and calls `synthesize` for nothing; it ends with every
  sentence said; a stop mid-clip gives `cut` in the sentence the fraction falls in; `NotAllowedError` gives `failed: 'blocked'` and
  `onBlocked`; any other failure plays today's loop from the first sentence and benches nothing; null plays today's loop; queued behind an
  utterance already speaking; a test utterance never looks one up.
- **agent-voice.test.js / halves-voice.test.js:** a prepared reminder's `say` carries `{ trip }`; another reminder's doesn't; with the first voice
  benched, a piece with a kept clip plays it (no request) while a reminder goes to the next voice.
- **pack-keeper.test.js:** a plan change on Wi-Fi or `unknown` starts the voice run in `POKE_MS`, and the pack's own download still waits the
  quiet minute; `cellular` or `offline` starts none; one run at a time; a run beside a pack download; the traveller's Download and Stop act
  on the pack only; `voiceStatus` counts own pieces only.
- **pack-download.test.js:** a download leaves `/offline/voice/` files as they were.
- **voice-service.test.js:** `synthesize` with `whole` asks an OpenAI-compatible voice whose Stream switch is on for its format (MP3), not PCM; a
  `pcmOnly` voice still for PCM; without `whole`, as today.
- **archive.test.js:** a Backup with history, a Share and a trip export of a trip with kept clips carry no file under `/offline/voice/`, no
  history entry for one and no blob only they name; a clip written and deleted during an export doesn't make it list again.
- **plan.test.js / live-plan-watches.test.js:** `pieceSaid` for each `pieceMoment`; the watches' fallbacks unchanged.
- **strings and l10n tests:** the line in ja, zh-Hans and zh-Hant.

## End to end (test/e2e/plan-ahead.spec.js, Chromium and WebKit)

With the stand-in voice first in Speech out (as the spec's `addVoice` helper puts it, plan-ahead.spec.js:57-66) and a trip of made-up places
whose day has a spot, a stop with notes and a time piece:
- The panel's line climbs to "3 of 3", with three requests to the stand-in whose `input`s are the three texts (the stop's with its notes).
- **Network gone** (`context.setOffline(true)`, and the stand-in stopped): Say it on each item plays (a spy on `HTMLMediaElement.prototype.play`
  added by `addInitScript` sees a blob source; the speaking bar shows) and the stand-in gets nothing; the simulation passes the spot: the
  "Prepared by Shiori" card, the clip plays, no request, the conversation's line "said aloud".
- A piece patched online: one request for its new text, the old file gone at the run's end; the count back to "3 of 3".
- With the phone's own voice first: no request, no line.
- A Backup of the trip (the existing backups helpers) holds no `/offline/voice/` file.
- In each language, the line.

Run with them, unchanged: plan.spec.js, pack.spec.js, voice-parts.spec.js, voice-modes.spec.js, koe-voice.spec.js, live-koe.spec.js,
backups.spec.js, restore.spec.js, roundtrip.spec.js, plan-alternatives.spec.js, plan-moments.spec.js, l10n.spec.js, trace.spec.js.

## Real things (RULES #12)

**The real check, before merge** (a few short calls on a free key; the user's "prefer free ones for testing"): the OpenRouter test key and its
free voice, `fish-audio/s2.1-pro-free:free` (annai's description, checked), first in Speech out with its default voice and style, in the built
app in Playwright Chromium and WebKit on the build machine.
- A made-up day of three English pieces (a spot, a stop with notes, a time piece, 60 to 90 words each) and two Japanese (150 to 250
  characters): 5 making requests, then one piece edited: 1 more. About 6 voice requests in all, well under the free 50 a day.
- **Measures:** bytes per clip and per second of speech (the clip's duration as decoded), bytes per character, its format; making time per
  clip (request to file written) and for the day; the day's size worked out from those and part 4's real check's pieces a day; that a kept
  clip plays offline in the real app (context offline: Say it and the spot's circle; zero speech-out requests in the Trace) in Chromium, and
  in WebKit where it plays MP3 on this machine (if its build can't, say so: the phone check covers it).
- Runs: one making pass per language; two offline plays per item per engine.
- A Gemini voice only if the main session wants the uncompressed case measured (the free Gemini keys through scripts/realtime/keys.mjs,
  two pieces); else §6's arithmetic stands.

**The user's phone check, after release** (for "Your checks"): on the installed app, with a provider's voice first in Speech out, prepare a
day (or open one prepared): the trip's Offline pack panel says "N of N kept"; turn on airplane mode; in an item's details tap Say it: Shiori's
voice, not the phone's. On a drive, pieces in her voice where there's no signal, and none late in a dead spot. Check 4bf stays as it is.

The command: `npm run check`, then the e2e specs above with Playwright.

---

# Open questions for the main session

Each with my recommendation first. Q1 touches the words the user read with their pick; the others are calls inside the agreed shape.

1. **Making where the phone can't say it's on Wi-Fi (every iPhone).** The draft the user picked from says "made on Wi-Fi"; Safari never says
   (documented). (a) **Keep her voice on Wi-Fi where the phone says, and on any connection where it can't** (recommended: else part 5 never
   runs by itself on the user's phone; a few MB a day; draft 2); (b) Wi-Fi only (an iPhone keeps nothing by itself); (c) a "Keep her voice"
   button in the panel (a tap, a part of its own). It reads the draft's "made on Wi-Fi" differently on the user's phone: ask the user or chief.
2. **The unit.** (a) **A clip per piece** (recommended: the agreed "a clip per piece", a fifth of the requests against free caps, fewer files);
   (b) per sentence (an edited piece keeps its other sentences; about 5 times the requests).
3. **Say it.** (a) **Says what annai says there (a stop's piece, then its notes) and plays the kept clip** (recommended: the preview is the real
   thing, offline too; changes part 1's main-session call); (b) the piece alone, as today: a stop with notes has no clip to play.
4. **Other places' pieces (part 3).** (a) **Kept too, after the items' own** (recommended: a swap at a closed place with no signal is the
   draft's own scene; more requests and room for places mostly never taken); (b) only the items' own: a swapped-in piece is kept at the next run
   with a connection.
5. **Free voices.** (a) **Keep with them too** (recommended: they cost nothing; draft 4 for the cap); (b) never with a voice priced 0: a free
   voice's traveller gets the phone's voice offline.
6. **Spend per day.** (a) **No clip is made while today's spend is past it** (recommended: work nobody listens to stays inside the traveller's
   limit; one read); (b) not read, as a voice said live isn't.
7. **Uncompressed voices.** (a) **Kept as they come** (recommended: no encoder path for voices that aren't the user's; draft 3); (b) turned into
   Opus or AAC with annai's encoder where it works, else as they come.
8. **Where the traveller sees it.** (a) **One line in the trip's Offline pack panel** (recommended); (b) also a clause on the Itinerary's pack
   line while some aren't kept; (c) nothing.

# Calls to confirm

Each place this spec goes beyond the user's words, the draft or the earlier specs:

1. **The keeper makes clips, not the pack's download,** in a slot of its own beside it, with no Stop, no progress line and no hour of rest
   (§2.1): the pack's Stop, Download and rest are untouched.
2. **It starts 2 s after a plan change** (`POKE_MS`), not the pack's quiet minute, so a day is mostly kept during Shiori's turn; a piece patched
   within that time costs one more request (§2.1, §6).
3. **A failure ends the run with nothing retried or rested,** and the next event's look tries again (§2.1).
4. **A full phone ends the run quietly,** as the pack's run by itself does; the storage card comes from the traveller's own writes (§2.1, §2.4).
   The brief named "today's storage-full card path"; this reads it as the pack's by-itself path.
5. **The key leaves out the language, the asked format and the refused style,** and drops `stream` and `voices` from the voice's settings
   (§2.2).
6. **The first voice's rests don't hold a kept clip back** (§2.3, §3): a piece plays in her voice while that voice rests after a hang.
7. **A clip that won't play goes to today's loop at once and isn't deleted** (§3): it can only come from a format this phone said it plays.
8. **Only pieces from today on are kept;** a passed day's clips go at the next run, and Say it for a passed piece goes the network way (§2.2).
9. **`/offline/voice/` in the trip's scope,** so two places learn of it (the pack's listing, the archive); the device's own scope, which never
   travels, would have needed a trip id in every name and a sweep at trip removal (§2.4).
10. **The archive leaves the clips' history entries out too,** so a clip run never makes an export list again or fail (§2.4).
11. **No clips for item-end lines or reminders** (§4); the README and limitations keep saying they wait on a dead link (§7).
12. **`pieceSaid` is a new shared helper** that `planWatches` takes its piece words from; nothing said changes (§2.2).
13. **The panel's count is the items' own pieces from today on;** other places' clips are made but not counted (§5).
14. **The phone-voice option is specified only as a conditional** on check 4bf, and the build doesn't wait for it (§4).
15. **Part 1's limit (a)'s last sentence and C526's entry and README line change words** (§7, drafts): narrower, with their approvals kept.
16. **A `whole` option on `synthesize`** turns a voice's Stream switch off for the making call only, so a streamed voice is kept compressed
    (§2.3); a module API gains an optional part in its options object.

# The offline pack's guides only the traveller's edition has: design and plan (2026-12-15)

Status: built on branch `edguide-next` (the build, 87c86ccc9; fix rounds 1 and 2 on top of it, and a words round after them, 2026-12-15, below), from this plan as revised from its two spec checks
(2026-12-15). Written read-only against main at 3fb7e4e4c by an Opus xhigh agent (brief: `.superpowers/briefs/edguide-plan-brief.md`). The real-wiki facts below were checked on 2026-12-15.
The main session's calls (2026-12-15): Q1 A and Q2 option 2, the recommended options (end of file); neither drops anything the user asked for, and both can be undone.
The main session's rulings on the spec checks (2026-12-15, `.superpowers/briefs/edguide-speccheck-opus.md` and `-haiku.md`), applied here:
- `Pack.guide` answers only names the download ran the online rule on: its third match level (a guide's title in another edition) goes, for both kinds of guide (the Haiku check's F-A, on main today, and F-B, F-C; the Opus check's F6). Section 4.
- Q2 stays option 2, its cost stated: it is paid at every download (the Opus check's F1). Section 7.
- The keep-old join takes only old guides of an edition still read (the Haiku check's F-D). Section 5.
- Q1 A's words: only a standing failure annai can't use (no text, a remark, "stopped early") holds a pack's new guides back for Try again; one that says the source is down does not (the Opus check's F2; keeper.js `byItself`). Q1.
- Corrections: the estimate (F3), the tests that change (F4), line numbers (F5), the brackets claim (F6), the run command (F7), and the builder's answers the checks asked for.
The main session's rulings on the build's reviews (fix round 1, 2026-12-15), applied in the sections named:
- A guides pass that does not finish keeps nothing of an edition no longer read, and claims in `voyage` only the editions it checked for every guide it holds. Sections 2, 5, 6.
- A Wikipedia list's title is kept for a guide only where English or the list's own edition settled it (the real 白山市 shape); any edition's page settles it, as online. Sections 1, 2, 6, 7.
- A change in the reading order of the guide editions since the download is a part lacking, so the keeper brings the guides again (the real 東北 shape). Sections 2, 5, 11. Round 2 replaced this rule with the next.
The main session's rulings on the re-review of fix round 1 (fix round 2, 2026-12-15), applied in the sections named:
- Any change of the guide editions since the download (one added, moved or taken off) decides the guides again: one comparison in the keeper, the non-English editions of `voyage` as written against the traveller's now, in order. It replaces round 1's reorder rule and reverses the editions build's "a language taken off asks for nothing" (2026-11-20). With the real pages (checked 2026-12-15: ja 東北 redirects to 東北地方, whose English link is Tohoku; zh 東北 to 中国东北, English link Northeast China) the pack holds English's guide Tohoku, asked by 東北, with its Japanese part. With Japanese taken off it went on answering Tohoku offline, and online with no request, until a download, where the tool's rule for Chinese gives Northeast China. A guide only Japanese has (a page with no English link) is passed over at once instead: `Pack.guide` skips an edition-only guide whose edition is not read. Sections 2, 5, 11.
- A title of an edition's Wikipedia list goes on to the editions only up to the last one whose list holds it, as a page of a later one would never be kept: fewer requests. For a 105-part trip with two editions besides English that is about 160 more than main asks today (192 in all); the first design asked 192 more (224 in all). Sections 6, 7.
- The estimate of a reorder or a take-off is not pinned: `lacking` counts only the editions the pack has no guides in. Section 5.
The words round (2026-12-15, after the re-review of fix round 2; words, comments, test names and one test fixture, no behaviour change), applied in the sections named:
- The pack differs from the tool until the keeper's run in a guide edition added, moved or taken off, and that run goes by itself by the keeper's usual rule, which a failure annai can't use that stands holds back for Try again unless another trigger is there, each independent of it: a changed plan, a stopped run, a source that is down (late, quiet, cut off, unreachable, no answer, a 429 or a 5xx), a file missing that no standing failure names (a language added), or a pack a month old (by its oldest file that counts, so once, and again when that one reaches a month: a file already a month old when the last run ended doesn't count toward its age, and a run that brought only some parts can be followed sooner; the fix of the same day after this build, keeper.js `byItself`). Sections 2, 4, 5, 11.
- A language with no Wikivoyage taken off brings no guides pass (with English alone left, nothing by itself). Section 4.
- The request figures give both what the build adds to today's and the totals. Section 7.
- The take-off account says which shape it is: with the real 東北 pages Tohoku still answers until a download, and an edition-only guide is passed over at once. Sections 5, 11.
- The 東北 tests model the real pages (redirects to 東北地方 and 中国东北). Section 8.

## The goal, in the user's words

- 2026-11-20 (U111): "for annai, the offline pack, maybe put as deferred to store non english pages as well? because might be helpful? as you also mentioned this is maybe not a rare case?"
- 2026-11-29, on why the pack matters: "… before we are out in the wild with maybe spotty internet".
- Standing, 2026-11-12: "what I prefer is simple and robust solutions. Again that is #1 in our agent rules. DO NOT miss that. Clever design sometimes also means accept known limitations early in design phase to avoid scope creeps and bring in more vectors".
- 2026-11-19, on why other editions are read at all: "can we pull the english and their edition? because politics orz. want to avoid potential conflicts caused by language based biases orz like some of the geopolitical sensitive issues orz".

The deferral this closes: docs/limitations.md, "A guide only the traveller's edition has is not in the offline pack".

## In short

- **The rule for which place a name means stays as it is.** English is asked first. Only a name English has no page for goes to the traveller's editions, in turn. The first edition with a page decides. One narrowing (round 1): a title of an edition's Wikipedia list is kept for a guide only where English or that list's own edition settled it (any edition's page still settles it, as online), as another edition's page by a Han-script title may be another place's (白山市). A name of the plan's may be kept from any edition, as before.
- **One change.** Today a page found that way with no link to English is dropped ("no link, no guide"). It becomes a guide: that edition's page and the pages it links to in the traveller's other editions. That is exactly what the guide tool answers online for that name.
- **One kind of guide.** A guide is an anchor page and its links. The anchor is English's page, or, for a name English lacks and no English page links to, the page the chain found. The pack's guides loop treats both the same. The only differences are where the anchor's links are asked and how its files are named.
- **The two-edition gap closes.** A Japanese page with no English link but a Chinese link (みどり市 and 綠市, real) stores the Chinese part too. The link comes from one request to the anchor's own Wikivoyage, the same request `linksIn` makes to English today.
- **Stored format:** English's guides stay in `guides`, byte for byte as now. The new guides go in a list of their own, `editionOnly`, which an older annai skips whole. In memory, both are one list, so every reader keeps its one loop. Files are keyed by `<edition>:<title>`. An English title can never take that form, because English Wikivoyage reads `ja:…` as an interlanguage link (checked).
- **A name finds a guide in the pack only where the download ran the online rule on it:** an English guide's English title, or a name in a guide's `asked` (the names the download asked the wikis and that led to it). A guide's title in another edition no longer answers by itself. That third match is how, on main today, a Spanish reader whose trip names Grenada gets Grenada (the country) for `guide("Granada")`, offline and online, where English Wikivoyage's "Granada" is the city (the Haiku check's F-A). This build fixes it. Section 4.
- **Code that changes:** `src/core/pack/download.js` (the guides pass, `readManifest`, `heldIn`, `linksIn`, `namesFor`) and `Pack.guide` in `src/core/pack/read.js`.
- **No code change** in the guide tool (places/index.js), the panel, the Trace or any user-facing string. Each is walked through in section 5. The keeper changed in rounds 1 and 2: any change of the guide editions since the download decides the guides again (section 5).
- **Two questions** change what gets built (end of file), both decided by the main session:
  - Q1: whether a pack from before this build fetches the new guides by itself. A.
  - Q2: whether each edition's own Wikipedia titles at its stops and along its route are asked, as English's are. The real wikis say they are how these guides are reached: at 3 of 3 Japanese-only towns, the town's own guide was among the nearest 20 Japanese Wikipedia titles. Option 2: they are asked, at every download (section 7 gives the cost).

## What the real wikis say (2026-12-15)

Plain GETs, 8 to 10 s apart, with a generic User-Agent.

| Asked | Answer |
|---|---|
| ja.wikivoyage, the names lookup the pack makes (`prop=pageprops\|langlinks&lllang=en`) for 中津市, 杵築市, みどり市, つがる市, ひたちなか市, 京都 | Each is a page with no English link. 京都 is a disambiguation page. |
| ja.wikivoyage, `prop=langlinks&lllang=zh` for the same titles | Only みどり市 has a link: zh 綠市. One answer, `batchcomplete`, no `continue`. |
| zh.wikivoyage 綠市 | A page linked to ja みどり市 alone, with no English link. zh by the name みどり市 is missing, so the Chinese part comes only through the Japanese page's link. |
| en.wikivoyage for みどり市, Midori, Nakatsu, Kitsuki, Hitachinaka, 中津市, 佐渡市, 伏見稲荷大社, Fushimi Inari Taisha | All missing. |
| en.wikivoyage for `ja:みどり市` and `zh:綠市` | Returned under `interwiki`, never as pages. A title can't start with an interlanguage prefix. |
| en.wikivoyage "Tsugaru"; "Sado" | Tsugaru redirects to Tsugaru Peninsula. Sado redirects to Sado Island, which has no language links. |
| ja.wikivoyage 佐渡市 | No English link. Links de "Sado" and fr "Sado". de "Sado" links ja 佐渡市 and fr, not English. |
| Texts (`extracts`) | 中津市 0.6 KB, 杵築市 0.6 KB, みどり市 0.8 KB, 綠市 0.4 KB, 佐渡市 1.1 KB, 伏見稲荷大社 6.1 KB. English guides measured 11 to 130 KB (plan.js SIZES). |
| ja.wikivoyage, `allpages` with a minimum size of 8000, 50 pages from 一 | 16 of 50 have no English link: wards, towns, a shrine (伏見稲荷大社, 19.8 KB of wikitext), a railway line. Two have other links: 佐渡市 (de, fr) and 中国歴代首都巡り (zh). |
| ja.wikivoyage, `allpages` from あ, 35 pages | 8 have no English link. One has a link: みどり市 (zh). |
| ja.wikipedia, nearest 20 within 10 km, then ja.wikivoyage by those titles | 中津市, みどり市 and 杵築市 (a point in each town): the town's own Japanese-only guide is among them. Kyoto Station: 京都駅 (Japanese-only). Takayama: 高山市 (linked to English Takayama). Beppu: none. |

**Not verified:**
- D2 on a real pair of pages (two editions, each with its own page for a name English lacks).
- Which script the user's own plans name places in.
- How often a Japanese-only page links to a Chinese one. Today's two batches found 1 of 8 and 1 of 16.

## 1. The route

**The chain** (unchanged online and in the pack):
1. English is asked the name.
2. Only on "missing" is the next edition of the reading order asked. A disambiguation page in an edition other than English passes the name on. English's own disambiguation page ends the chain.
3. The first edition with a page is the anchor. The name is settled there.
4. Every other edition's part is the page the anchor links to.

**What the pack does with the anchor:**
- **Anchor with an English link** (today): English's guide by that title, the name in its `asked`. D1 stays closed.
- **Anchor with no English link** (new): the guide is the anchor page itself. Its `also` is the page it links to in each of the traveller's other editions, asked from the anchor's own Wikivoyage. English is never among them: the page has no English link, which is why it is a guide of its own.

**Why this is the smallest route.** Each alternative weighed:
- **The design check's sketch** (section 2, "Alternative, if chief wants the edition-only guides kept": a second kind of guide fed by today's own-guide code). That code is gone. Bringing it back means a second name resolution and a second loop. Every finding of editions A and B stood on that second loop. Here the loop is the one English's guides run; only the anchor's edition varies.
- **Store the anchor alone and leave its links out.** One loop shorter, but it keeps the "one gap". A reader of Japanese and Chinese would get みどり市 in Japanese alone from the pack, online too: the tool's `need` is empty when the pack's guide answers and Chinese is in `voyage`. Online without the pack, the same call gives both parts. That is D1's shape: the pack silences an edition online.
- **Read the anchor's links in its own text request** (`prop=extracts|langlinks`, as the tool does). No extra request, but the links would then refresh only with the text, once a month. A language added since would find a fresh text and no link to its edition. The links lookup is what English's guides already do at every download, so it is one rule for both.
- **Store each anchor's links in every language** (the design check's (b), for these guides alone). More stored state for a language not read yet. Rejected there, for the same reason.

**Does it bring back an earlier failure?**
- **Kashmir, Granada, Georgia, Congo, Mérida:** no. English is still asked first, and a name it has a page or a list for never reaches another edition.
- **D1 (台湾 for a Chinese reader):** no. A page with an English link still becomes English's guide.
- **D2:** no. A name settled in one edition is not asked of the next (the `settled` rule at download.js:417), so the pack never holds two editions' meanings of one name.
- **A pack answer that mixes two places:** no. `Pack.guide` still returns one guide's parts.
- **File-name collisions between an English title and an edition's title:** no. The new guides' files are keyed by `<edition>:<title>` (section 3).
- **One edition's meaning replacing English's:** no. `Pack.guide` answers a name only where the download asked it of the wikis by the online rule, or where it is an English guide's English title (section 4). A title in another edition that the download never asked is read online, where English is asked first. This also closes a shape on main today (F-A: Granada for a Spanish reader whose pack holds Grenada).

## 2. Each shape, online today and offline after the build

"Reader" is the traveller's guide editions. English is always among them and always asked first.

| Shape | Online `guide(name)` today | The pack after the build |
|---|---|---|
| A name only in the traveller's script whose first page has an English link (台湾 for zh and en; 東京 for ja and en) | English's guide and the edition's linked part (Taiwan, 臺灣) | **Unchanged:** English's guide, the name in `asked`, the edition in `also`. Same place, same parts. D1 stays closed. |
| A name English lacks whose first page has no English link (中津市 for ja and en) | English missing, so ja's 中津市 anchors. Its links name no edition read: the Japanese part alone. | `editionOnly`: `{ edition: 'ja', title: '中津市', asked: ['中津市'], also: [] }`. Offline, and online with the pack (no request): the Japanese part alone. Same. |
| The same for a reader of ja, zh and en (みどり市) | ja's みどり市 anchors. zh comes through its link, 綠市: both parts. | `also: [{ edition: 'zh', title: '綠市' }]`, from one `lllang=zh` request to ja.wikivoyage. Both parts, in the reading order. Same. **The gap closes.** |
| The same with zh before ja in the reading order | zh by the name is missing, then ja anchors, and zh comes by its link | zh is asked the name and answers missing. ja settles it, and zh comes by ja's link. Parts in the order zh, ja. Same. |
| D2: two editions each with their own page for a name English lacks | The first edition in the reading order anchors. The next only by its link. One place. | The first edition settles the name and the next is never asked it. One guide, one place. Same. |
| English's disambiguation page | English's list | No guide, as now. Offline: "Not in the offline pack: ask Kokoro." |
| 京都 for a ja-only reader (ja's disambiguation page, no later edition) | Japanese's list | No guide, as now. |
| A chain that stops on a failed edition | That edition's error (the tool's rule) | The failure is recorded. Guides the pack had by the unsettled names stay, of either kind (an edition-only guide only while its edition is read), with their files. That edition and the ones after it stay out of `voyage`, as now. |
| A guides pass that does not finish (English's names lookup fails, a stop, English Wikivoyage given up, or an error in the guides block) | Not a read | Nothing of an edition no longer read stays (an edition-only guide, or an English guide's part in it): its files go at this download's manifest. The old guides of the editions read stay with their files. `voyage` is the old one limited to the editions read and, when the pass published guides of its own, to the editions asked by name whose links lookups came for every guide it found: a new guide whose links lookup failed in a stopped run reads its missing edition online (みどり市: Japanese alone with no request, where online gives Japanese and Chinese). |
| A title of an edition's Wikipedia list that another edition's page stands for (白山市 in Japanese's list near Matto Station in Hakusan, Ishikawa; ja Wikivoyage has no page, zh Wikivoyage's redirects to 白山, Baishan in Jilin, linked to en "Baishan"; real, 2026-12-15) | The tool's rule by the name: English first, then the editions in the reading order: Chinese's Baishan | No guide: the title is settled by an edition that is not its list's own, so it is no guide's and in no `asked`; online reads it by the tool's rule. The chain runs as online, but a title goes on only to the editions up to the last whose list holds it (Chinese after Japanese is not asked 白山市 at all: nothing of its page would be kept). A name of the plan's (the trip names 白山市) may be kept from any edition, as before. A title in two editions' lists is the own of both. An earlier edition's page ends the chain and drops it too: with Chinese before Japanese, a Japanese title Japanese has its own page for is settled by Chinese's page and is no guide (Japanese is never asked; online gives Chinese's), where Japanese first keeps Japanese's page. |
| The guide editions changed since the download: moved, or one taken off (東北: English has no page; ja's is Tohoku in Japan, zh's Northeast China; real, 2026-12-15) | The first edition in the new order with a page decides | Until the keeper's run the pack keeps the old answer (a guide only a language taken off has is passed over at once, section 4). The keeper compares the non-English editions of `voyage`, as written, with the traveller's now, in order, and any difference (one added, moved or taken off) means the guides are decided again: `why` is 'missing', and `byItself` by the usual rule (on Wi-Fi, or a connection the browser doesn't name; a standing failure annai can't use waits for Try again, unless another trigger is there (the rule in the rulings at the top), and the old answer stands meanwhile). English moving changes nothing: it is asked first wherever it stands. A language taken off brings that one pass, and its files, the Wikipedia parts' too, go with it. |
| A name the download never asked that is a guide's title in another edition: Granada for a reader of Spanish and English whose trip names Grenada (the pack holds English's Grenada, its Spanish part "Granada"; the Haiku check's F-A, real pages) | English's "Granada", the city | **No guide** (on main: Grenada, both parts, offline and online, since the tool serves the pack's answer when nothing is lacking). Online it is read, English first: the city. Offline: "Not in the offline pack: ask Kokoro." |
| An edition-only guide's linked title, never asked (綠市 for a reader of Japanese, Chinese and English whose pack holds みどり市 with its Chinese part 綠市) | zh by the name 綠市 anchors: the Chinese page and its Japanese link | No guide by that name. Read online; offline "Not in the offline pack". By the name the trip gave (みどり市), both parts from the pack. |

## 3. The stored format

**The manifest** (`/offline/pack.json`, `format: 1`, not bumped: a pack may be someone's only offline copy, as on 2026-11-19 and 2026-11-20):

```json
{
  "guides": [{ "title": "Big Sur", "asked": ["Big Sur"], "path": "/offline/wikivoyage/g….json", "also": [] }],
  "editionOnly": [{ "edition": "ja", "title": "みどり市", "asked": ["みどり市"], "path": "/offline/wikivoyage/g<hash of 'ja:みどり市'>.ja.json", "also": [{ "edition": "zh", "title": "綠市" }] }],
  "voyage": ["en", "ja", "zh"]
}
```

- **`guides`:** English's, exactly as now. An older annai reads it as it always has.
- **`editionOnly`:** written on every new manifest, `[]` for none. One entry per guide only an edition has.
  - `edition`: the anchor's edition, never `en`.
  - `title`: the anchor's title there.
  - `asked`: the names that led to it, as for English's.
  - `path`: its anchor file.
  - `also`: the traveller's other editions the anchor links to, in the reading order, whether or not their text came (as English's `also`).
- **`voyage`:** same meaning, now covering both kinds. See "What `voyage` means now" in section 6.
- **Files:** `guideFile(key, edition)` as now, with `key` the English title, or `<edition>:<title>` for an edition-only guide.
  - An English guide's files: `g<hash(title)>.json` and `g<hash(title)>.<e>.json`.
  - An edition-only guide's files: `g<hash("ja:みどり市")>.ja.json` (the anchor) and `g<hash("ja:みどり市")>.zh.json` (the linked part).
  - They can't share a name: an English title never starts with an interlanguage prefix (checked). Two edition-only guides of different editions with the same title differ by the prefix. A hash collision is as unlikely as one between two English titles today.
  - The files stay `kind: 'wikivoyage'` in `files`. An older annai never reads such a file by its kind (it skips them in `loadPack` and `counted`), so no kind of their own is needed.
- **In memory, one list:** `readManifest` returns `guides` as English's entries followed by the `editionOnly` entries, each with its `edition`.
  - The `Guide` typedef gains `edition?: string`, absent for English's. "One field, one meaning": the anchor's edition. An English guide has no `edition` key at all (not `'en'`, not `undefined` as a key) wherever guides are matched by it: the pass's `join` matches `x.edition === edition` with English's `undefined`, and the returned manifest is compared with `readManifest`'s by deep equality.
  - An `editionOnly` entry without a string `edition`, or with `en`, is dropped, as an entry without a title is today.
  - The download writes the split back: English's to `guides`, the rest to `editionOnly`. The manifest it returns lists English's first, then the edition-only ones, the order `readManifest` gives (pack-download.test.js:1146 asserts the two are equal).
- **An older annai reading a new manifest:**
  - It builds its manifest from the fields it knows, so `editionOnly` is skipped whole. It sees English's guides, exactly as before this build.
  - Its next download keeps none of the new guides' files (its `files` doesn't name them). The manifest it writes has no `editionOnly`, and this one fetches them again (Q1's rule).
  - Why a list of its own and not `edition` on a `guides` entry: an older reader would take such an entry for English's and show a Japanese text as "English Wikivoyage". Lesson 2026-11-20 (the second stage's own kind) says such a record goes where that reader drops it.
- **A manifest from before the build:** every guide, file and count reads as now. Only `voyage` is at stake, which is Q1.
- **Lessons:** yes, the manifest is a stored format.
  - Add a `docs/lessons-full.md` entry and its one line in `docs/lessons.md`, both under "2026-12-15 The pack's guides only an edition has: a guide is an anchor and its links, listed apart for older readers, and found only by the names the download asked". The proposed lesson is in section 9.
  - The 2026-11-20 entry ("a guide's file for each edition, named by English's title") stays as written. This one extends it: the identity is the anchor's, English's or the edition's.

## 4. Finding a guide by name (`Pack.guide`)

**Today's order:** its English title, then a name that led to it, then its title in an edition. `pack-read.test.js` "a name is one guide's alone" pins it.

**The order after the build.** A guide answers a name only where the download ran the online rule on that name, or where it is an English guide's English title. The first level that finds any guide answers, one guide, never parts of two:
1. **An English guide's English title,** as now. This is what English answers online for its own title. An edition-only guide's own title is not matched here.
2. **A name that led to it (`asked`), any guide:** the chain's own answer for that name at the download. An edition-only guide's own title answers here when the download asked it (a trip that names 中津市 asks 中津市), and not otherwise.

The third level (a guide's title in another edition, an `also` title or an edition-only guide's own title) goes, for both kinds of guide. A title in another edition that the download never asked is read online, English first, as any name the pack never asked.

```js
// read.js, Pack.guide
const guides = this.manifest.guides.filter((x) => !x.edition || editions.includes(x.edition));
const g = guides.find((x) => !x.edition && norm(x.title) === n) ?? guides.find((x) => x.asked.some((a) => norm(a) === n));
```

**Why the third level goes (the Haiku check's F-A, F-B and F-C; the Opus check's F6).** A title in an edition was never asked of English by the download, so the pack can't know what English answers for it:
- **F-A, on main today (real pages, 2026-12-15):** es.wikivoyage "Granada" is the country Grenada (it links en "Grenada"); en "Granada" is the city (its es link is "Granada (España)"). A reader of Spanish and English whose trip names Grenada holds English's Grenada with its es part "Granada". `guide("Granada")` answers with Grenada from the pack, offline, and online too: places/index.js serves the pack's answer when nothing is lacking. English Wikivoyage answers the city.
- **F-B (the same shape through an edition-only guide's own title)** and **F-C (the Sado shape: de and fr "Sado" linked from ja 佐渡市, en "Sado" a redirect to the unlinked Sado Island)** are the same match.
- **F6:** en.wikivoyage "Georgia (country)" has es "Georgia" and it "Georgia", so a Spanish or Italian reader's pack answered `guide("Georgia")` with the country, where English answers its list.

**What is lost:** offline, a name in another edition the download never asked (an English guide's Japanese title カンブリア, when the trip named "Cambria, California") reads online only, and offline says "Not in the offline pack: ask Kokoro", as any name the pack never asked. Under Q2 option 2 the traveller's editions' own titles at its stops and along its route are asked, so the names a traveller is likely to use there still answer offline.

**An edition-only guide counts only while its edition is read.** Online, the chain reaches it only then. After a language is taken off, its guides are passed over, and their files go at the next download. For a language whose Wikivoyage annai reads, the keeper brings that download by itself, except where a failure annai can't use stands and no other trigger is there (a file missing that no standing failure names, which a take-off with another edition still read brings: its second stages' names change; a pack a month old), which waits for Try again (section 5). For a language with none (Korean) the guides are not decided again: with English alone left nothing is brought by itself, and its Wikipedia files stay until a download comes (with another edition still read, the second stages' names change and the pack is missing for that). `Pack.articles` treats a language taken off the same way.

**Unchanged:** the brackets rule (never "Georgia" for "Georgia (country)" by English's title; with the third level gone, never by an edition's plain title either); the pinned "the title wins, never both" test; the return shape (each of the given editions the guide is in, text empty where its file is missing or broken).

## 5. Everything else that reads guides

All checked against today's code. None needs a code change, only comments.

**The guide tool (src/plugins/places/index.js:505-599):**
- **`held`** (the pack's parts with text) and **`linked`** (the editions `Pack.guide` returned) work as they are. For an edition-only guide they are its anchor and its `also`.
- **`lacks`** (:521): editions not held that are linked (text missing) or outside `voyage` (never asked).
  - English is never linked from an edition-only guide and is always in `voyage`, so it is never named as lacking. Correct: online has no English part for that name either, since `Pack.guide` answers only by the names the download asked, and English answered those missing (section 4).
  - A Chinese part whose text failed is linked, so it is read online by its title and named offline. A language added since is outside `voyage` and read online by the anchor's links, as for English's guides.
- **The anchor for online reads** (:568, `held.get('en') ?? [...held.values()][0]`): for an edition-only guide, the first held part in the reading order. Its links are the anchor's (Wikivoyage's language links are Wikidata's, the same on each page). Only its titles are read, as now.
- **`lacking`, `quiet`, `noLinks`:** unchanged.
- **The tool's description and words:** unchanged. "From English Wikivoyage and from the Wikivoyage of each of the user's languages that has the guide" stays true.
- **Koe's offline `guide`:** the same code.

**The keeper (src/core/pack/keeper.js):**
- `why` and `byItself` gain one condition, `changed` (round 2, replacing round 1's reorder rule): the non-English editions of the manifest's `voyage` (as written: the order the last pass asked them in, or the old one cut to the editions it checked) differ from the traveller's non-English guide editions now, compared in order. Any difference, an edition added, moved or taken off, makes the pack `missing`, and it comes by itself by the usual rule: a failure annai can't use that stands holds the change itself back for Try again (`changed && !manifest.failed.length`), and the keeper's other triggers, independent of it, still bring a run: a changed plan, a stopped run, a source that is down (late, quiet, cut off, unreachable, no answer, a 429 or a 5xx), a file missing that no standing failure names (a failure names the plan file it is about, by its path; a language added brings its Wikipedia files, which no failure names, so it goes by itself, whatever failed at the same parts in another edition; a failure kept by an earlier annai names none, so its missing files bring one run), and a pack a month old (by its oldest file that counts, so once, and again when that one reaches a month: a file already a month old when the last run ended doesn't count toward its age, and a run that brought only some parts can be followed sooner; `byItself` in keeper.js). No new stored field. English is left out of both lists: it is asked first wherever it stands. The check is `others(manifest.voyage) !== others(voyage)` in keeper.js, so with every non-English edition taken off `lacking` is empty and `changed` still counts it. Q1 decides only what `voyage` reads as for a pack from before.
- **`estimate`** (`estimate(fetched, manifest.guides.length, lacking)`, called in `status` in keeper.js, defined in plan.js): `fetched` is the plan's files missing and those a month old now (so Try again's figure counts a part a failed run left a month old; the download also fetches again a fresh second stage whose list is newer, which the estimate leaves out); each guide, of either kind, is counted at `SIZES.guideEdition` (8 KB) for each lacking edition, the editions the pack did not ask (not in its `voyage`). English is never lacking for an existing manifest, so no guide is counted at an English guide's size (the first version of this plan said 65 KB: the Opus check's F3). A reorder or a take-off adds no lacking edition, so it adds nothing: which English texts change can't be known before the names are asked, so the figure is a guess either way. A guide file a month old is not counted either (its editions would need working out file by file), so the button may read "about 0 bytes" for a failure of the guides alone (no text, a failed lookup), a change of editions that adds no lacking one, or a second stage under a month old that waits on newer lists (the download fetches it, the estimate doesn't count it) (each ruled Not an issue, as the shape for English guides' parts on main; no test pins those bytes). Before the first download, `likelyGuides` (one guide for every two names) stays as it is.
- The `pack.download` event's `guides` count includes both kinds.

**The Offline pack panel (src/ui/offline-pack.js):** `holds()` counts `m.guides.length` and the "Guides:" line lists every title, so "Guides: Big Sur, 中津市." needs no change. No new string, so docs/translating.md is untouched.

**The Trace (src/ui/screens/trace.js:331):** the event's count, unchanged.

**The download's progress:**
- `total` gains each guide of either kind and each linked part, from the generalized links map (section 6). `done` reaches it on every path: a failed anchor text adds the parts it takes with it, as now.
- The labels are "Wikivoyage: みどり市" and "Wikivoyage: 綠市", from `partWords`.
- The names and links lookups stay inside the one "finding the guides" step, as now, Q2 option 2's names lookups too (the Opus check's question f: one step, however long it runs).

**Keep-old copies:**
- **A failed text:** the old copy stays and the link stays in `also` (as now, via `guideIn`).
- **A failed links lookup from an anchor edition:** the guide keeps its old `also` entry for that edition and its file (the "Its lookup didn't come" branch, keyed by the guide's path as now; an edition-only guide's path is its own file key's, so its old copy is found by it), and that edition stays out of `voyage`.
- **An anchor edition whose host was given up** (three failures in a row before its links lookup): the lookup is skipped and counted as a part left for the rest of the run (`left`, as a guide's text is when its source was given up), and its guides keep their old `also` entries as above.
- **A failed names lookup:** the old guides by the unsettled names stay (`join` with the old guide's edition): English's, and an edition-only guide only while its edition is still read (one of the traveller's guide editions). Nothing is fetched or kept through this join from an edition outside them, so an edition-only guide of a language taken off goes with its files at that download (the Haiku check's F-D).
- **A guides pass that does not finish** (English's names lookup failed, a stop, English Wikivoyage given up after three failures in a row, or an error in the guides block): `if (!guidesDone)` keeps the old guides of either kind with every file `heldIn` names, of English and of the editions still read: an edition-only guide of an edition taken off, and an English guide's part in it, are not kept, so their files go with this download's manifest (round 1; before, they stayed to the next finished download). `voyage` is the old one limited to the editions read, and, when the pass published guides of its own (the guides it pushed before it ended: `published`), to the pass's own `voyage` (the editions asked by name whose links lookups came for every guide it found), which the old one is cut by. So a guide it published with no check of an edition is not claimed for it, and the keeper or the tool reads that edition online; with nothing published, only the cut to the editions read.

**Removal:**
- A guide no longer named, of either kind, is not in `guides`, so its files are not in `files` and go at the manifest write (`gone`), as now.
- A page that gains an English link becomes English's guide at the next download. Its edition-only files go.
- A language taken off: its edition-only guides are never found again and go with their files, and so does an English guide's part in that edition, at the next download, finished or not (round 1); for a language whose Wikivoyage annai reads, the keeper brings that download by itself (round 2: any change of the guide editions, section 5), except where a failure annai can't use stands and no other trigger is there (the rule in the rulings at the top).

## 6. The build, step by step (src/core/pack/download.js unless named)

Line numbers in sections 5, 6 and 8 that point into code or tests are main's, at the commit this plan was written against; the branch's differ, so find them by the names.

1. **Typedefs** (`GuideEdition` and `Guide` at :34-37, `Manifest` at :49-53):
   - `Guide` gains `edition?: string`: the anchor's edition, none for English's. Its `title`, `path` and `also` are then the anchor's.
   - `GuideEdition`'s comment (:34, "by the guide's title") says its file is by the guide's key and the edition.
   - The `Manifest` comment says how `guides` and `editionOnly` are stored, and what `voyage` covers now.
   - The header comment (:12-21) and the one above `rest` (:402-404) say the new rule. "no link, no guide" goes.
2. **Files:**
   - `guideFile` (:145-149): its doc says the key is English's title or `<edition>:<title>`, with the reason.
   - `idOf` (:143): its comment says the fingerprint is of the guide's key ("its English title's fingerprint" no longer holds for an edition-only guide).
   - A module-private `fileIn(g, edition)`: `guideFile(g.edition ? \`${g.edition}:${g.title}\` : g.title, edition)`. The one rule that names a guide's file in an edition, for the writer and for `heldIn`.
   - `heldIn` (:151): `[{ edition: g.edition ?? 'en', title: g.title, path: g.path }, ...g.also.map((a) => ({ ...a, path: fileIn(g, a.edition).path }))]`.
   - Tests build paths with `guideFile('ja:中津市', 'ja')`, not with an export made for them (lesson 2026-11-06).
3. **`readManifest`** (:154-171): `guides` is English's entries then the valid `editionOnly` entries, each with its `edition`. `voyage` follows Q1 A:

   ```js
   // A pack from before the guides only an edition has kept nothing of what the other editions had alone: read as English alone, as a pack from before editions, so the keeper brings them.
   voyage: Array.isArray(m.voyage) && Array.isArray(m.editionOnly) ? m.voyage.filter((e) => typeof e === 'string') : ['en'],
   ```
4. **The guides pass** (:391-476):
   - **`join(title, names, edition)`:** finds by title and edition in `found` (`x.edition === edition`, English's `undefined` on both sides), else adds `{ title, asked }` with `edition` only when one is given.
   - **The translation loop** (:410-426): each page with `en` goes to `translated` as now; each page without it is `join(g.title, g.asked, e)`. The `settled` rule is unchanged. Round 1: the names a page leads to are first cut to those the edition may keep (`mine`: a name of the plan's, or a title of that edition's own list); a page left with none is dropped, so a title of another edition's list is joined to no guide, linked or not, and is in no `asked`; the page still settles the names (the chain ends there, as online). Round 2: an edition is asked only the names left that it or a later edition may keep (`mine`), so a title is not asked of the editions after the last whose list holds it.
   - **Old guides kept by unsettled names** (:429): `join(g.title, names, g.edition)`, so each keeps its kind, for English's and for an edition-only guide whose edition is in `others` (still read); never one of an edition outside them (F-D).
   - **`linked` becomes anchor edition → other edition → titles:**
     - For `'en'` (always, with English's guides' titles alone) and for each edition that anchors a guide in `found`, in the reading order, ask `linksIn(titles of that anchor's guides, from, e)` for each other edition `e` of `others` (never the anchor's own).
     - English's lookups are exactly today's, and come first.
     - A failure counts under the anchor's host (`textSource(from)`: `'wikivoyage'` for English, as now); an answer starts that host's count over.
     - An anchor edition whose host was given up: its lookups are skipped, each counted with `left`.
     - `guidesStuck()` ends the loop, as now.
   - **`voyage`:** after the loop, each `e` of `others`, once, in the reading order, when `e` was named (as now) and every anchor's lookup into `e` came. Today only English's must come. **What `voyage` means now:** the editions asked by name, and by the links of every guide the pass found, to the pass's end. This is stricter, so an edition left out has its parts read online instead of a missing part read as "none". Its order is the reading order's, and the keeper compares it with the reading order now (section 5). A pass that does not finish writes the old `voyage`, cut to the editions read and, with guides of its own published, to those this pass's `voyage` holds.
   - **`total`:** `found.length` plus, for each guide, the editions its anchor's links name.
   - **The guide loop** (:444-472) runs over `found`, both kinds:
     - `a = g.edition ?? 'en'`; `guideIn(g, a, g.title)` first (it takes the guide and uses `fileIn`).
     - Then each `e` of `others` but `a`, by `linked.get(a)?.get(e)`, with the keep-old branch as now.
     - `guides.push({ ...g, path: fileIn(g, a).path, also })`.
5. **`linksIn`** (:730-747) takes `from` (the anchor's edition) and asks `voyageApi(from)`, naming `voyageWhere(from)` in its failure words. For English, the request and the words are today's.
6. **The manifest write** (:489-495): the in-memory `manifest` keeps the one list, English's first (the keeper logs its count, and the download returns it). What is written splits it:

   ```js
   const stored = { ...manifest, guides: guides.filter((g) => !g.edition), editionOnly: guides.filter((g) => g.edition) };
   ```
7. **Q2 option 2** (`namesFor`, :642-663, and `rest`, :405):
   - Read the titles of every Wikipedia list (`kind: 'wikipedia'`, not a second stage) of each of the traveller's guide editions (an edition with a Wikivoyage: wiki.js `VOYAGE`, so never Korean's), not English's alone: the same parts' lists English's titles come from, nearest first as now.
   - Return the names for English (the plan's, then every list's titles merged nearest first), the names for the other editions (the plan's, then the other editions' lists' titles, nearest first), and, for each of those titles, the editions whose list holds it (`own`, round 1).
   - `rest` is the second, those English lacks. English Wikipedia's titles stay English's alone, as now: asking Japanese Wikivoyage by them would find almost nothing. An edition's page settles one of the lists' titles, but it is kept for a guide only when that edition's list holds it, or the name is the plan's (`own`, round 1); and a title goes on only to the editions up to the last whose list holds it (round 2).
   - The comment above `fetchParts(todo.filter(isList))` (:347-351) says the guides read every guide edition's lists.
8. **read.js `Pack.guide`** (:165-189): the order and the filter of section 4, with its doc comment (the brackets clause as section 4 has it).
9. **places/index.js:** comments only, at :518-519 if wanted ("one its guide links to" now covers an edition's own guide). No code.

## 7. Requests

The reference is the design check's arithmetic. Under today's rule (c), per guides pass:
- **English by name:** ⌈candidates/50⌉.
- **Each other edition by name:** ⌈names left/50⌉ while any are left.
- **English by the translated titles:** ⌈titles/50⌉, if any.
- **Links:** ⌈English's guides/50⌉ for each of the k non-English guide editions.
- **Texts:** one per guide and per linked part, at the first download and once a month after.

**This build adds** (O = guides only an edition has, L = their linked parts):
- **Links from each anchoring edition:** ⌈its edition-only guides/50⌉ into each of the other k−1 non-English editions.
  - k = 1 (Japanese and English): none.
  - k = 2 (Japanese, Chinese and English): one request for each edition that anchors any, so 1, at most 2.
- **Texts:** O + L, at the first download and once a month after. Today's pages are 0.4 to 6.1 KB.
- **No new name requests** under Q2 option 1. Q2 option 2's name requests are below.

**A trip named in English** (each place an English page), under Q2 option 1 only: nothing is asked of the other editions by name, as today, so **+0**. Under option 2, the one decided, it pays the editions' names lookups below all the same (the first version of this plan said +0 without this condition: the Opus check's F5).
- A name English lacks goes to the editions already today.
- A page found by an English-spelled name adds its text, plus one links request at k = 2 (rare in Japanese and Chinese, whose titles are in their own scripts).

**A trip named in the traveller's script:** today's requests, plus O + L texts and the links requests above.
- Example: 20 Japanese place names for a reader of Japanese, Chinese and English. If each has a Japanese page and the sample's rate holds (11 of 21 without an English twin), about 10 are Japanese-only; at today's rate about 1 of them links Chinese.
- That is +1 links request and +11 texts, about 12 requests: about 17 s at the download's own figure of about 1.4 s a request (the 1 s gap plus a 0.2 to 0.56 s answer).
- With Japanese alone: +10 texts, about 14 s.

**Q2 option 2 adds name requests, at every download.** Each guide edition's list titles (the non-English ones) are asked of English, then of the non-English editions in turn while unsettled, up to the last edition whose list holds the title (round 2: a page of a later edition would be dropped, so it is not asked). Most titles have no Wikivoyage page, so most pass through all of those.
- With D distinct titles per edition, k non-English guide editions and U = ⌈D/50⌉ requests for one list's titles:
  - **Today** English is asked its own list's titles, U requests.
  - **The build adds** the kD titles of the other lists to English's, and asks the edition at place i (from 0) in the reading order the (k−i)D titles that its own list or a later edition's holds.
  - That is about (k + k(k+1)/2)U requests **more** than today, and (k + 1 + k(k+1)/2)U in all, at most: it assumes no title is found on the way, so each is asked up to its own list's edition, and no title is in two lists.
  - Counted on made-up lists (2026-12-15: 12 stops, 1,280 titles an edition, U = 26): 156 names requests at k = 2 against 28 on main, 78 against 27 at k = 1.
  - Before round 2 every title went through every edition: k(1+k)U more, (k + 1 + k²)U in all. At k = 2 and D = 1,600 that was 192 more (224 in all).
- Figures below: requests more than today (in all), and the minutes at the download's own 1.4 s a request.
- **About 40 parts** (my estimate for a trip of about 20 stops; D about 600, taking about a quarter of the 800 titles as shared between overlapping parts, also an estimate; U = 12):
  - k = 1: 24 more (36 in all), about 34 s more (50 s in all).
  - k = 2: 60 more (72 in all), about 1.4 min more (1.7 min in all).
- **A 105-part trip** (D about 1,600 by the same estimate; U = 32):
  - k = 1: 64 more (96 in all), about 1.5 min more (2.2 min in all).
  - k = 2: 160 more (192 in all), about 3.7 min more (4.5 min in all).
  - With no title shared by two parts (D about 2,100: 105 parts of 20 titles; U = 42), at k = 2: 210 more (252 in all), about 5 min more (about 6 min in all).
- **Every download pays them, not the first alone** (the Opus check's F1). The guides pass, its names lookups with it, runs at each download: the keeper's own update after a plan change on the road, Try again and Download the rest too (the guides pass in download.js; nothing caches the names). On such an update the parts are mostly fresh, so the guides pass is most of the run, and it comes before the second stages and before OpenStreetMap's parts (on main, download.js :353, :486 and :487: the lists', the second stages' and OpenStreetMap's fetches):
  - a 20-stop trip: about +34 s (Japanese) to +1.4 min (Japanese and Chinese) a download;
  - a 105-part trip with two editions: the guides pass goes from about 45 s (English's names) to about 4.5 min, so the new stop's OpenStreetMap places come about 3.7 min later, and a spotty link has that much longer to cut the run before them;
  - data: about 0.5 MB more a download (160 more answers of about 3 KB, measured by the Opus check).
- For scale, on a first download today's lists take about 7 min and the second stages about 12 min on the same trip, and Overpass takes hours.
- It also finds more English guides: a Japanese title whose page links English (高山市, Takayama).
- The main session kept option 2 with this cost stated (2026-12-15): the user's "store non english pages as well? because might be helpful?" (U111) is met where the traveller is, at its stops and along its route, not only for the places the trip names.

**Q1 option A adds one guides pass by itself** for each pack from before the build, at its next look (when no standing failure annai can't use holds it back and no other trigger is there: Q1).
- That pass makes today's name and link requests, Q2 option 2's names, and the new texts.
- English's texts and their parts are fresh (under a month), so they are kept, not asked again.

## 8. Tests

**Realistic data**, all real and public (2026-12-15):
- **中津市 and 杵築市:** Japanese-only towns, no links.
- **みどり市:** Japanese-only, linked to zh 綠市. zh by the name みどり市 is missing.
- **佐渡市:** Japanese-only, linked to de and fr "Sado". en "Sado" redirects to Sado Island, an unlinked page.
- **伏見稲荷大社:** a Japanese-only sight.
- **つがる市:** Japanese-only, beside en "Tsugaru" → Tsugaru Peninsula.

The test kit's `voyageWorld` already answers a non-English edition's `prop=langlinks&lllang=…` from that edition's table (`links`). Its names lookup already gives `en` only where the entry has one. No kit change is needed.

**test/unit/pack-download.test.js**
- **Rewrite "a page with no link to English is no guide…"** (:1441) as "a page with no link to English is that edition's guide, its name settled there (中津市, 杵築市 for a reader of Japanese, Chinese and English)":
  - `editionOnly` entries, files at `guideFile('ja:中津市', 'ja')`, `also` empty.
  - Chinese is not asked the names; `voyage` is `['en', 'ja', 'zh']`.
  - No English file; the in-memory `guides` holds both kinds.
- **New, みどり市:** "a reader of Japanese and Chinese: a Japanese page with no English link brings the Chinese page it links to":
  - The ja→zh request (`lllang=zh` on ja.wikivoyage.org), 綠市's text from zh, zh never asked the name.
  - The same with zh first in the reading order: zh asked the name (missing), then ja, parts in the order zh, ja.
- **New, keys:** "an English guide and an edition's own guide never share a file, whatever their titles":
  - A made-up Spanish shape: English's Granada with its es link "Granada (España)", and an es-only "Granada" reached by the name "Granada (ciudad)".
  - Both es texts are kept, each in its own file.
- **New, Q2 option 2:** "an edition's Wikipedia titles near a stop reach its guides English lacks":
  - A stop named "Nakatsu Station" whose Japanese list holds 中津市 gets ja's 中津市.
  - English is asked the title first.
  - English Wikipedia's titles are asked of English alone.
  - A language with no Wikivoyage (Korean) has its list read for nothing.
- **Extend :1485 (a names lookup fails):** an old edition-only guide by a name left stays with its files and its link. The "dropped" part also removes an edition-only guide and both its files.
- **New, F-D:** "a names lookup that fails never brings back a guide of a language taken off": a reader of Japanese, Chinese and English with ja's 中津市; Japanese taken off; Chinese's names lookup refused. No request to ja.wikivoyage.org, the guide is not in the manifest, and its files go.
- **New:** "a links lookup from the anchor's edition fails: the guide keeps its link and file, that edition stays out of voyage, the failure names ja.wikivoyage.org, and the next run brings it".
- **Extend :1562 (progress reaches its total):** an edition-only guide whose anchor text fails takes its linked part with it, counted.
- **Extend :996 / :1534 (a stop):** a stop during an edition-only guide's linked part keeps the guide with its link.
- **New:** "a page that gains an English link becomes English's guide at the next download; the edition's own files go".
- **New, stored format:**
  - The JSON on disk has English's in `guides` (byte-compatible) and the rest in `editionOnly`, `[]` for none.
  - An `editionOnly` entry without an edition, or with `en`, is dropped on read.
  - **For an older reader:** every entry of the stored `guides` is English's, its file English's by its title (`guideFile(title)`), so a reader that knows only `guides` (main's `readManifest`) shows no edition's text as English's. The builder also runs main's `readManifest` and `Pack.guide` on a manifest this build wrote, once, and reports it.
- **Changes (the Opus check's F4, and the third level gone):**
  - :1151: `pack.guide('カンブリア', ['en'])` gave English's Cambria by its Japanese title; it gives `[]` now (online, English has no page by that name and no other edition is read).
  - :1394's `pack.guide('京都市', …)` ("by its title in an edition") gives `[]` now: the download asked 京都, not 京都市.
- **New, F-A:** "Granada for a Spanish reader whose trip names Grenada: the pack holds Grenada with its Spanish part Granada, and `guide('Granada')` finds no guide" (fails on main, passes on the branch). The same in plugin-places, through the tool.
- **Unchanged and still pinned:**
  - :1394 (台湾, ジョージア, 京都: D1), but for its 京都市 line above.
  - :1456 (D2 with English links). Add a variant in which neither edition's page has an English link: one Japanese guide.
  - :1432 (京都 list).
  - :1347, :1363, :1379 (Kashmir, Granada, Georgia).
  - :1207 (a pack from before editions).

**test/unit/pack-read.test.js**
- **New:** "a guide only an edition has":
  - Found by a name that led to it (its own title, when the download asked it).
  - Not by its own title when the download never asked it, and not by its linked title (綠市).
  - Read in the editions given, in their order.
  - None while its edition is not given.
- **New:** "a name English's guide was asked by is English's, and an edition's own guide titled so answers it only through its own `asked`": two guides, English's asked by "X", an edition-only guide titled "X" asked by "Y". "X" gives English's; "Y" the edition's.
- **Change** :195: the names カンブリア and 坎布里亞 (titles in editions, never asked) give `[]`; English's title and the asked name still give the three parts.
- **Keep** :219 ("a name is one guide's alone") as pinned; it still passes (ジョージア is in its guide's `asked`).

**test/unit/pack-keeper.test.js**
- **New, Q1 A:** "a pack from before this build with Japanese listed (`voyage` `['en', 'ja']`, no `editionOnly`)":
  - It is missing and brings the guides by itself; English's texts and parts are not asked again.
  - With a standing failure annai can't use (no text), it is missing and waits for Try again (`byItself` false), as such packs do now.
  - Modelled on :214.
- **Hand-written manifests:** under Q1 A, one that stands for a pack of this version and is read for `voyage` gains `editionOnly: []`. pack-read's (:204, :225) don't need it: `Pack.guide` reads no `voyage`. ui-pure's (:1060-1096) don't either: they never pass `readManifest`. plugin-places :1752 and pack-keeper :882 patch a manifest `downloadPack` wrote, which already has it. Packs made by `downloadPack` need nothing. Beyond `voyage:`, grep the shorthand: plugin-places' `mcwayPack` (:1351) and `packAsked` (:1575) patch `voyage` with `{ ...m, voyage }` and need `editionOnly: []` (the Opus check's F4: :1593 and :1627 fail without it), and so does :1414, which sets `m.voyage`.

**test/unit/plugin-places.test.js**
- **New:** 中津市 for ja and en, with the pack offline, with it online (no request) and without it: the Japanese part alone each time, no line.
- **New:** みどり市 for ja, zh and en: both parts from the pack with no request, the same parts online without it.
- **New:** an edition-only guide whose linked part's text failed: read online by 綠市, named offline.
- **New:** Chinese added since the download to a pack with a Japanese-only guide: read online by the Japanese page's link; offline, "Chinese Wikivoyage isn't in the offline pack yet…".
- **New, F-A:** Granada for a Spanish reader whose pack holds Grenada: with the pack, online, English's Granada (the city) is read; offline, "Not in the offline pack: ask Kokoro." On main the pack's Grenada answers both.
- **Change** :1414: by カンブリア (Japanese's title, never asked), the pack has no guide; the test reads it by English's title and by the asked name.
- **Unchanged:** :1697 (台湾), :1714 (Kashmir), :1747.

**test/unit/ui-pure.test.js:** one assertion that a manifest with an edition-only guide says "2 Wikivoyage guides" and "Guides: Big Sur, 中津市."

**test/e2e/pack.spec.js:** a new test, "with Japanese listed, a guide only Japanese Wikivoyage has comes into the pack, counted and named on the panel; Wikivoyage is sent names only".
- **Stand-ins:** the route extended to ja.wikipedia.org, ja.wikivoyage.org and www.wikidata.org (the second stage). ja.wikivoyage answers 中津市 with no `langlinks`, en.wikivoyage answers it missing.
- **Setup:** Japanese listed, as the l10n spec sets languages. Under Q2 option 2, a trip of its own with a stop named "Nakatsu Station" whose Japanese list holds 中津市 and whose English list holds a title English Wikivoyage has (Kyushu). A Japanese stop beside the Big Sur stops would put an ocean's way between them, thousands of parts.
- **Expect:** "2 Wikivoyage guides" and "Guides: Kyushu, 中津市." (English's first); 中津市 asked of ja.wikivoyage by name; no position in any Wikivoyage request.
- **If the helpers make it short:** also drive one `guide` call through the model stand-in with the context offline, as other specs drive a tool, and read the tool result: "中津市 (Japanese Wikivoyage, offline pack of …)".

**Round 1 (2026-12-15): tests added** (each fails on 87c86ccc9 and passes after):
- **pack-download.test.js:**
  - "a names lookup that fails, Chinese's or English's, never brings back a guide of a language taken off": the old test, its English case added (voyage `['en', 'zh']`).
  - A stop before the guides keeps nothing of a language taken off either, an English guide's Japanese part with it.
  - An unfinished pass claims only the editions its lookups checked for the guides it published: a failed links lookup into Chinese and a stop leave Chinese out of `voyage` (みどり市).
  - A list's title kept for a guide only where English or its own edition settled it: 白山市 near Matto Station, in both reading orders, with the title also in Chinese's list (kept), and as a name of the plan (kept). Page shapes real, 2026-12-15 (zh 白山市 redirects to 白山, linked en "Baishan"; ja has no page; en has Baishan).
- **plugin-places.test.js:** the stop-plus-failed-links shape through the guide tool online (みどり市: Chinese read online by the title Japanese's page links to).
- **pack-keeper.test.js:** a reorder of the guide editions (東北, ja and zh swapped) is missing and by itself, the next download answers by the new order, and English moving asks for nothing (round 2 flipped its last step: an edition taken off asks for something now).

**Round 2 (2026-12-15): tests added or changed** (the first two fail on 654acbd8f, round 1's head, and pass after):
- **pack-keeper.test.js:**
  - New, "Japanese taken off since the download" (the real 東北 shape, through the keeper's own run on Wi-Fi): missing and by itself; the run gives Northeast China, `voyage` `['en', 'zh']`, no Japanese file left, and nothing loops. The kit's trip has no stops, so no Wikipedia part: with stops, taking a language off also renames the second stages' files, and the pack is missing for that alone, so the test would pass on 654acbd8f's keeper too. The Wikipedia files going is the language-added test's. The 東北 pages are the real ones (ja 東北 redirects to 東北地方, English link Tohoku; zh 東北 to 中国东北, English link Northeast China; English's links point to those titles).
  - **Pinned assertions flipped by the ruling:** "a language added…" (from the editions build of 2026-11-20: "Chinese and Korean taken off: nothing is missing, and nothing is asked by itself"): taking Chinese off is missing and by itself, its files go, English's guides are not asked again, and Korean (no Wikivoyage) counts for nothing; and the reorder test's last step (round 1: "Japanese taken off asks for nothing"), which moved to the new test above. Both are named for it.
- **pack-download.test.js:**
  - 白山市's test: Chinese is asked the title where it comes before Japanese, not where it comes after (the chain's skip); a new test for the zh-first shape where Japanese has its own page for its own list title (Japanese first keeps its guide; Chinese first, its page settles the title and drops it: the title is no guide's).
  - New: a names lookup English refuses keeps what the pack had of the editions read (中津市 and みどり市 with its Chinese page, `voyage` as it was). Names corrected: "voyage names no edition this download's lookups did not reach, unless the pass published nothing: then it is the old voyage cut to the editions read" (the words round); the links-lookup failure names Chinese as the edition left out of `voyage` and Japanese as the failure's source; the :218 test checks that English is asked a Japanese title before Japanese is.
- **plugin-places.test.js:** the stop-plus-failed-links test asserts `voyage` `['en', 'ja']` and that the answer is the one without the pack.
- **pack-read.test.js, pack-keeper.test.js:** two comments say what their fixture holds.

**The real-wiki check, for the builder:** repeat the GETs of the table above, spaced, with a generic User-Agent, and record the date. Each should still answer as it did:
- ja names lookup for 中津市|みどり市|京都 (pages without `en`; 京都 a disambiguation page).
- ja `lllang=zh` for みどり市 (綠市, no `continue`).
- en `titles=ja:みどり市` (under `interwiki`).
- zh 綠市's text (non-empty).
- Under Q2 option 2: ja.wikipedia's nearest 20 at 中津駅 (holds 中津市).
- F-A: es.wikivoyage "Granada" (links en "Grenada"), en.wikivoyage "Granada" (links es "Granada (España)") and en "Grenada" (links es "Granada").

**Run:** the repo uses `node:test`, not vitest (the Opus check's F7): `node --test --test-timeout=120000 --import ./test/unit/pin-phone.js test/unit/<file>` for the five unit files under the 8G cap, then `npm run check` and `npx playwright test test/e2e/pack.spec.js`.

## 9. Docs

- **docs/limitations.md:** the deferred entry "A guide only the traveller's edition has is not in the offline pack" goes when this is released (its row closes).
  - Under Q2 option 1 it is replaced by a proposed known limitation (needs an OK):
    - **Heading:** "Offline, a guide only the traveller's edition has comes only for the places the trip names".
    - **Sees:** offline, `guide` has such a guide for the trip's places and the itinerary's stops. One for a place near a stop that the trip doesn't name is read online only: a town whose guide is only in Japanese, reached at 3 of 3 towns by Japanese Wikipedia's titles; 京都駅 at Kyoto Station. English's guides are found by English Wikipedia's titles too, but the editions' own titles are not asked.
    - **Why:** each edition's titles would be asked of English and of each edition in turn, the requests in section 7.
    - **Revisit:** a traveller misses such a guide offline.
  - Under option 2, the one decided, no entry is needed.
- **README.md :156:** "Offline, a Wikivoyage guide only your own language's edition has (none in English) isn't in the pack yet (planned); online it is read." becomes "Offline, a Wikivoyage guide only your own language's edition has (none in English) is in the pack too, with its pages in your other languages", with "for the places your trip names" under Q2 option 1.
- **docs/superpowers/specs/2026-10-15-annai-design.md:**
  - **The offline pack's Wikivoyage guides bullet** (§11.5; line 1033 on main):
    - "a guide being English's page and its links, so the pack stores one kind of guide" becomes "a guide being a page and its links: English's page, or, for a name English has no page for whose first page in the chain links no English page, that page".
    - "a page with no link to English is no guide, and its name is not passed on" becomes "a page with no link to English is a guide of its own, its links asked of its own Wikivoyage (one request an edition for 50 guides), its files by its edition and title (`ja:<title>`, a form no English title can take), listed in the manifest's `editionOnly` (which an older annai skips), and its name is not passed on".
    - The `voyage` clause gains "and by the links of every guide the pass found". Under Q1 A, it also gains "a pack from before `editionOnly` reads as English alone".
    - Under Q2 option 2, "then English Wikipedia's titles at the stops' parts" gains "and each edition's, asked of English first and of the editions in turn (English's titles of English alone)".
  - **The Places row's `guide` clause** (the guide row's last clause; line 512 on main) becomes: "the pack gives one guide for a name, never a part of two, and only for a name the download ran the online rule on (an English guide's English title, or a name that led to a guide; never a title in another edition the download didn't ask, which is read online, English first, so the pack never answers a name with another place than English would: never without its bracket …); a guide only an edition has counts while that edition is read".
- **docs/superpowers/plans/2026-10-16-m5c-offline-pack.md:** left as it is. It is that build's dated record, and already predates `also` and `voyage`; the editions builds left it too.
- **docs/translating.md:** untouched. No string changes.
- **docs/lessons-full.md and docs/lessons.md** (section 3).
  - **Proposed lesson:** a record of a new kind that an older reader would take for the kind it knows goes where that reader skips it whole, and the new reader merges it back into the one list its callers read. A cache whose last pass couldn't have kept the new kind reads as not having asked for it, so the path that brings what is lacking brings it, with no migration. And a cache of a source's answers answers only the questions it asked the source: a key it holds that the source's own rule was never run on (an edition's title, never asked of English) is no question it can answer, so such a name is read from the source (F-A).
  - That sharpens LESSONS.md's line "A reader left installed while its writer moves on takes the fields it knows…" (where a skipped field would change what the record means). That edit is for the main session to propose: agent-rules changes need the user's OK.
- **docs/progress.md:** the main session's row (not this plan's).

## 10. Size

`npm run check` measures the size budget. I did not read scripts/size.mjs (as the brief says).
- **Estimate of the source added:** download.js about +1.6 KiB (the generalized links loop, the split write, `readManifest`'s list and `voyage` rule, `fileIn`, comments); read.js about +0.3 KiB; Q2 option 2 about +0.3 KiB more.
- **In all:** about +2 KiB if the budget counts source bytes, less if it counts compressed bytes.
- **The builder** doesn't touch `scripts/`: it reports the size step's measured KiB and the budget it names, and the main session raises the budget at merge, with its reason.

## 11. Corners ruled (proposed buckets)

- **A name matched by a guide's title in another edition (F-A, on main): fixed by this build.** The first version of this plan ruled the "Sado" shape Not an issue and kept the third level. The Haiku check found the same match answering Granada with Grenada for a Spanish reader on main today (real pages), offline and online with the pack. The third level goes (section 4), so the Sado shape, F-A, F-B and the Opus check's F6 (es/it "Georgia") no longer arise: those names are read online, English first.
- **Guide editions moved or taken off since the download: fixed in rounds 1 and 2.** D2's shape is real (東北: English has none, ja's page is Tohoku in Japan, zh's Northeast China; 2026-12-15). With ja, zh then reordered to zh, ja, the pack kept Tohoku offline and online with no request, and the keeper saw nothing to do (round 1 fixed it). With Japanese then taken off, the same for the real pages (ja 東北 redirects to 東北地方, whose English link is Tohoku; zh 東北 to 中国东北, English link Northeast China; checked 2026-12-15): a trip naming 東北, downloaded reading ja then zh, holds English's guide Tohoku, asked by 東北, with its Japanese part. With Japanese off, `Pack.guide` went on answering Tohoku (its English part) offline, and online with no request, and the keeper said nothing to do (it asked for nothing for a language taken off since the editions build of 2026-11-20, as it does on main for the plan's names), where the tool's rule for Chinese gives Northeast China (round 2 fixed it). A guide only Japanese has (its page with no English link) is not this shape: `Pack.guide` passes over it at once, offline "Not in the offline pack" and online asked. The keeper now compares the non-English editions of `voyage`, as written, with the traveller's now, in order, and any difference decides the guides again (section 5). Until the keeper's run (which waits for Try again where a failure annai can't use stands and no other trigger is there) the pack answers by the old editions.
- **A language taken off: its guides are passed over at once** (`Pack.guide`'s filter), and their files go with the next download's manifest, finished or not (round 1: an unfinished pass keeps nothing of it, as the names join never did); for a language whose Wikivoyage annai reads, the keeper brings that download by itself (round 2), except where a failure annai can't use stands and no other trigger is there.
- **A title of one edition's list that another edition's page is a different place for (白山市): fixed in round 1** (section 2). The pack stores no guide for it; online it is read by the tool's rule. What is lost, by the first edition with a page settling it: a Japanese list title whose only Wikivoyage page is in a later edition than its own, with an English link, is no guide of the pack; and one whose own edition comes after an edition that has a page for it too (Chinese before Japanese in the reading order): that page settles the title and is dropped, so Japanese's own page is never asked and no guide is kept (online the tool gives Chinese's page). Both are read online by the tool's rule, even where the page dropped is the place meant. The rule keeps what an edition itself has for its own list's title, where no earlier edition has a page for it.
- **An edition page whose English link leads to no English guide** (a disambiguation page or a deleted page): no guide, as today. Language links are Wikidata sitelinks, which follow moves and don't join a place to a disambiguation item. Not an issue.
- **One place reached by two names through two editions** (a Japanese-only page and the Chinese page linking it, each anchored by its own name): two guides with the same two texts. Both answers are right; only the bytes are doubled, in a rare case. Not an issue.
- **A page that gets an English twin later:** the pack's guide answers alone, online too, until the next download (at most a month, as any change on Wikivoyage). Inherent to a snapshot.

## Calls to confirm

1. **The route.** Generalize the guides loop so a guide is an anchor page and its links, the anchor being English's page or the chain's page with no English link. It does not revive the own-guide code the design check's sketch named, and the two-edition gap is closed, not proposed as a limitation.
2. **A list of its own on disk.** `editionOnly`, written on every new manifest, keeps older readers from showing a Japanese text as English's. It is merged into `guides` in memory. `format` stays 1.
3. **File keys `<edition>:<title>`,** relying on the interlanguage prefix, checked on en.wikivoyage (2026-12-15).
4. **`Pack.guide`'s third level goes** (the main session's ruling on the spec checks, 2026-12-15): a guide answers a name only by an English guide's English title or a name in its `asked`, for both kinds. It fixes F-A on main. What is lost: offline, a title in another edition the download never asked reads online only ("Not in the offline pack: ask Kokoro" offline), as any name the pack never asked. Edition-only guides are passed over while their edition isn't read. Pinned assertions that change: pack-download :1151 and :1394's 京都市, pack-read :195's カンブリア and 坎布里亞, plugin-places :1414.
5. **`voyage` is stricter:** an edition enters only when every anchor's links into it came, not English's alone.
6. **No code change** in places/index.js or the panel. No new user-facing string. keeper.js changed in rounds 1 and 2 (items 12 and 13).
7. **The estimate is unchanged:** each guide of either kind counts at `SIZES.guideEdition` for each lacking edition, as English's do.
8. **The "Not an issue" corners** in section 11 (the Sado shape is gone with the third level).
9. **Against the brief:** under Q1 A a manifest from before the build does not read exactly as now. Its `voyage` reads as English alone; its guides, files and counts read as now.
10. **Q2 option 2, the main session's call kept with its cost stated:** every download, the keeper's update on the road included, pays the editions' names lookups before OpenStreetMap's parts (section 7: about +34 s to 1.4 min on a 20-stop trip, about 3.7 min more on a 105-part trip with two editions, about 5 min more where no two parts share a title, about 0.5 MB more).
11. **The keep-old join** takes only old edition-only guides whose edition is still read (F-D).
12. **Round 1 (2026-12-15), the main session's rulings on the build's reviews:**
    - An unfinished guides pass keeps nothing of an edition no longer read, and its `voyage` claims only editions it checked for every guide it holds.
    - A Wikipedia list's title is kept only where English or the list's own edition settles it. What is lost is in section 11.
    - A reorder of the guide editions is a part lacking: the keeper brings the guides again by itself, by the usual rule (widened in round 2, item 13).
    - The tests that did not test what they said, and the words that said what the code did not do, are corrected.
13. **Round 2 (2026-12-15), the main session's rulings on the re-review of round 1:**
    - Any change of the guide editions since the download (one added, moved or taken off) decides the guides again: one comparison in the keeper (section 5), by itself by the usual rule. It reverses the editions build's "a language taken off asks for nothing" (2026-11-20). What it costs: taking a guide language off brings one guides pass, by itself on Wi-Fi except where a failure annai can't use stands and no other trigger is there (a file missing that no standing failure names, which a take-off with another edition still read brings; a pack a month old) (English's fresh texts are not fetched again), the language's files go with that pass, and the button may read "about 0 bytes".
    - A title goes on only to the editions up to the last whose list holds it (section 6): fewer requests, no other change in what the pack keeps.
    - The estimate counts only the editions the pack has no guides in; a reorder's or a take-off's is a guess (round 1 counted every non-English edition at 8 KB a guide, which overcounted a reorder and undercounted one that changes English's texts).
    - The words and the tests the re-review found wrong are corrected.
14. **The words round (2026-12-15), after the re-review of round 2:** words, comments, test names and one test fixture; no behaviour change in src.
    - The pack differs from the tool until the keeper's run in a guide edition added, moved or taken off, and that run goes by itself except where a failure annai can't use stands and no other trigger is there (the rule in the rulings at the top).
    - A pack a month old goes by itself when its oldest file that counts reaches a month, so once, and again at the next one (`old` in `byItself`): a file already a month old when the last run ended doesn't count toward its age (keeper.js `oldest`, the fix of the same day after this build: on main before it, a failing part's old copy held the pack old and started a run every hour, for ever; a run that brought only some parts can be followed sooner). The keeper's old header (on main) said "an answer annai can't use that stands holds back only a change of the guide editions and a missing part, for Try again, and only in a pack under a month old", and its comment said a month-old pack goes by itself whatever stands; the code did that, and now does it once.
    - The 東北 tests model the real pages. The kit has no stops, so the take-off test still isolates the `voyage` comparison.
    - The request figures give what the build adds to today's and the totals.

## Questions (each changes what gets built)

**Q1. A pack downloaded before this build: should it fetch the new guides by itself?** The main session's call (2026-12-15): A.
- **A (recommended): yes, by reading its `voyage` as English alone** (one line in `readManifest`). This is the rule a pack from before editions already follows ("no `voyage` is English alone").
  - The keeper then says "Download the rest", or "Try again" where a part failed, and brings the guides by itself, by its usual rule (while annai is on screen with the trip open; on Wi-Fi, or on any connection where the browser doesn't say).
  - **Not by itself where a failure annai can't use stands** (the Opus check's F2): an Overpass "stopped early", a guide with no text, a `said` answer. Such a standing failure holds the new guides back for Try again, as it does such packs now, unless another trigger brings a run: a pack a month old (by its oldest file that counts: a file already a month old when the last run ended doesn't count toward its age), or a file missing that no standing failure names (a language added). One that says the source is down (late, quiet, cut off, unreachable, no answer, a 429 or a 5xx) does not hold it: the keeper brings the pack by itself then (keeper.js `byItself`: `saysDown`).
  - English's texts and parts are fresh, so they are kept.
  - Until that run (Try again's, for a pack with such a failure): online, an English guide without a part in the traveller's edition costs one links request per call. Offline, an English guide with no page in that edition shows "Japanese Wikivoyage isn't in the offline pack yet; it comes with the pack's next download", the same line a pack shows today after a language is added.
  - What waits on it: whether the brief's "a manifest from before the build reads exactly as now" holds for `voyage`.
- **B: no, read it exactly as now.**
  - Its edition-only guides come only at its next download for another reason: a month after its oldest part, or a plan change.
  - The panel shows no button meanwhile, because nothing reads as missing. A traveller who downloaded before the update and leaves tomorrow has no way to get them but editing the plan.

**Q2. Which names reach a guide only an edition has?** The main session's call (2026-12-15): option 2.
- **Option 2 (recommended): the trip's places and stops, and each edition's own Wikipedia titles at its stops and along its route, as English's guides are found by English Wikipedia's.**
  - **Evidence (2026-12-15):** at 中津市, みどり市 and 杵築市 (a point in each town), the town's Japanese-only guide is among the nearest 20 Japanese Wikipedia titles. At Kyoto Station, 京都駅's Japanese-only guide is too. The English design found the stops' own names (hotels, lodges) reach no guide.
  - **Cost:** the name requests in section 7 (estimates), at every download, the keeper's update after a plan change on the road included, before OpenStreetMap's parts: about +34 s (Japanese) to +1.4 min (Japanese and Chinese) a download on a 20-stop trip; about 3.7 min more on a 105-part trip with two editions (about 5 min more where no two parts share a title); about 0.5 MB more. About 6 lines of code.
  - **The lists read:** the same parts' Wikipedia lists English's titles come from, of each guide edition only (no Korean); their titles are merged after the plan's names, nearest first, as English's are.
  - **The rule is unchanged:** English is asked each title first.
  - The user's words this serves: "store non english pages as well? because might be helpful".
- **Option 1: the trip's places and stops only**, as the editions are asked today.
  - No name requests added.
  - A Japanese-only town reaches the pack only when the trip names it in that edition's own title.
  - Needs the narrowed known limitation in section 9, with the user's OK. It narrows U111 ("store non english pages as well") to the places the trip names.

## Questions a builder would have

- **Where do `fileIn` and the key rule live?** In download.js, module-private. `heldIn` (exported, read by read.js) uses it. Tests build paths with `guideFile('<edition>:<title>', edition)`.
- **What does `guideIn` take?** The guide (for its key) and the edition and title, in place of the key string.
- **Is the in-memory manifest the stored one?** No, on purpose. `readManifest` merges, and the download's write splits. The returned manifest (the keeper logs it) is the merged one, like what `readManifest` gives.
- **Which hand-written test manifests need `editionOnly: []`?** Those meant as packs written by this version that read `voyage` (grep `voyage:` in test/unit, and the shorthand `{ ...m, voyage }` and `m.voyage =`: section 8). Packs made by `downloadPack` need nothing.
- **Does `findGuides` change?** No. Its non-English answer already carries `en` only where a page links English, and `settled` already counts both.
- **Under Q2 option 2, are English Wikipedia's titles asked of the editions?** No. `rest` stays the plan's names plus the other editions' titles that English lacks.
- **Does anything else read `manifest.guides`?** The panel (count, titles), the keeper (estimate, event) and the Trace (count). All are fine with the merged list. Nothing reads `editionOnly` but `readManifest`.
- **The size budget:** the builder doesn't touch `scripts/`; it reports the size step's measured KiB and its budget, and the main session raises the budget at merge.
- **When does `voyage` take an edition?** Once, after every anchor's links lookup into it came (the Haiku check's question 2), in the reading order.
- **An English guide's `edition`?** None: no key at all, not `'en'` (question 3), so `join` matches it by `undefined` and the returned manifest deep-equals `readManifest`'s.
- **An edition-only guide's keep-old copy?** Found by its own file key, its path (question 4).
- **The returned manifest's order?** English's first, then the edition-only ones, as `readManifest` gives (the Opus check's question b).
- **An anchor edition whose host was given up?** Its links lookups are skipped and counted with `left` (question e).
- **Progress?** One step for finding the guides, however long (question f).

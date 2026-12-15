# The offline pack's guides only the traveller's edition has: design and plan (2026-12-15)

Status: plan, not built. Written read-only against main at 3fb7e4e4c by an Opus xhigh agent
(brief: `.superpowers/briefs/edguide-plan-brief.md`). The real-wiki facts below were checked on 2026-12-15.
The main session's calls (2026-12-15): Q1 A and Q2 option 2, the recommended options (end of file); neither drops anything the user asked for, and both can be undone.

## The goal, in the user's words

- 2026-11-20 (U111): "for annai, the offline pack, maybe put as deferred to store non english pages as well? because might be helpful? as you also mentioned this is maybe not a rare case?"
- 2026-11-29, on why the pack matters: "… before we are out in the wild with maybe spotty internet".
- Standing, 2026-11-12: "what I prefer is simple and robust solutions. Again that is #1 in our agent rules. DO NOT miss that. Clever design sometimes also means accept known limitations early in design phase to avoid scope creeps and bring in more vectors".
- 2026-11-19, on why other editions are read at all: "can we pull the english and their edition? because politics orz. want to avoid potential conflicts caused by language based biases orz like some of the geopolitical sensitive issues orz".

The deferral this closes: docs/limitations.md, "A guide only the traveller's edition has is not in the offline pack".

## In short

- **The rule for which place a name means stays as it is.** English is asked first. Only a name English has no page for goes to the traveller's editions, in turn. The first edition with a page decides.
- **One change.** Today a page found that way with no link to English is dropped ("no link, no guide"). It becomes a guide: that edition's page and the pages it links to in the traveller's other editions. That is exactly what the guide tool answers online for that name.
- **One kind of guide.** A guide is an anchor page and its links. The anchor is English's page, or, for a name English lacks and no English page links to, the page the chain found. The pack's guides loop treats both the same. The only differences are where the anchor's links are asked and how its files are named.
- **The two-edition gap closes.** A Japanese page with no English link but a Chinese link (みどり市 and 綠市, real) stores the Chinese part too. The link comes from one request to the anchor's own Wikivoyage, the same request `linksIn` makes to English today.
- **Stored format:** English's guides stay in `guides`, byte for byte as now. The new guides go in a list of their own, `editionOnly`, which an older annai skips whole. In memory, both are one list, so every reader keeps its one loop. Files are keyed by `<edition>:<title>`. An English title can never take that form, because English Wikivoyage reads `ja:…` as an interlanguage link (checked).
- **Code that changes:** `src/core/pack/download.js` (the guides pass, `readManifest`, `heldIn`, `linksIn`) and `Pack.guide` in `src/core/pack/read.js`.
- **No code change** in the guide tool (places/index.js), the keeper, the panel, the Trace or any user-facing string. Each is walked through in section 5.
- **Two questions** change what gets built (end of file):
  - Q1: whether a pack from before this build fetches the new guides by itself.
  - Q2: whether each edition's own Wikipedia titles near the stops are asked, as English's are. The real wikis say they are how these guides are reached: at 3 of 3 Japanese-only towns, the town's own guide was among the nearest 20 Japanese Wikipedia titles.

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
- **One edition's meaning replacing English's:** handled by the match order in `Pack.guide` (section 4). The one corner left is the "Sado" shape in section 11.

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
| A chain that stops on a failed edition | That edition's error (the tool's rule) | The failure is recorded. Guides the pack had by the unsettled names stay, of either kind, with their files. That edition and the ones after it stay out of `voyage`, as now. |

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
  - The `Guide` typedef gains `edition?: string`, absent for English's. "One field, one meaning": the anchor's edition.
  - An `editionOnly` entry without a string `edition`, or with `en`, is dropped, as an entry without a title is today.
  - The download writes the split back: English's to `guides`, the rest to `editionOnly`.
- **An older annai reading a new manifest:**
  - It builds its manifest from the fields it knows, so `editionOnly` is skipped whole. It sees English's guides, exactly as before this build.
  - Its next download keeps none of the new guides' files (its `files` doesn't name them). The manifest it writes has no `editionOnly`, and this one fetches them again (Q1's rule).
  - Why a list of its own and not `edition` on a `guides` entry: an older reader would take such an entry for English's and show a Japanese text as "English Wikivoyage". Lesson 2026-11-20 (the second stage's own kind) says such a record goes where that reader drops it.
- **A manifest from before the build:** every guide, file and count reads as now. Only `voyage` is at stake, which is Q1.
- **Lessons:** yes, the manifest is a stored format.
  - Add a `docs/lessons-full.md` entry and its one line in `docs/lessons.md`, both under "2026-12-15 The pack's guides only an edition has: a guide is an anchor and its links, listed apart for older readers". The proposed lesson is in section 9.
  - The 2026-11-20 entry ("a guide's file for each edition, named by English's title") stays as written. This one extends it: the identity is the anchor's, English's or the edition's.

## 4. Finding a guide by name (`Pack.guide`)

**Today's order:** its English title, then a name that led to it, then its title in an edition. `pack-read.test.js` "a name is one guide's alone" pins it.

**The order after the build.** The first level that finds any guide answers, one guide, never parts of two:
1. **A guide's title in English:** English's guides by their title, as now. This is what English answers online for its own title.
2. **A name that led to it (`asked`), any guide:** the chain's own answer for that name at the download.
3. **A guide's title in another edition, the editions in the reading order given:** an edition-only guide's own title in its edition, or any guide's `also` title in that edition.
   - Online, the chain asks the editions by name in that order. With two editions, the first that holds the title decides, as online.
   - Today's level 3 takes the first guide in the list with an `also` title in any edition, read or not.

```js
// read.js, Pack.guide
const guides = this.manifest.guides.filter((x) => !x.edition || editions.includes(x.edition));
const titled = (/** @type {string} */ e) => guides.find((x) => heldIn(x).some((h) => h.edition === e && norm(h.title) === n));
const g = titled('en') ?? guides.find((x) => x.asked.some((a) => norm(a) === n)) ?? editions.filter((e) => e !== 'en').map(titled).find(Boolean);
```

**Why an edition-only guide's own title is not level 1.** English answers a name before any edition does. If English's guide was found by "X" (`asked`) and an edition-only guide is titled "X" (reached by another name), online English answers "X". Level 2 before the edition's titles gives the same answer. Match an edition-only guide's own title at level 1 and the edition's page answers instead: "one edition's meaning of a name replacing English's".

**An edition-only guide counts only while its edition is read.** Online, the chain reaches it only then. After a language is taken off, its guides are passed over, and their files go at the next download. `Pack.articles` treats a language taken off the same way.

**Unchanged:** the brackets rule (never "Georgia" for "Georgia (country)"); the pinned "the title wins, never both" test; the return shape (each of the given editions the guide is in, text empty where its file is missing or broken).

## 5. Everything else that reads guides

All checked against today's code. None needs a code change, only comments.

**The guide tool (src/plugins/places/index.js:505-599):**
- **`held`** (the pack's parts with text) and **`linked`** (the editions `Pack.guide` returned) work as they are. For an edition-only guide they are its anchor and its `also`.
- **`lacks`** (:521): editions not held that are linked (text missing) or outside `voyage` (never asked).
  - English is never linked from an edition-only guide and is always in `voyage`, so it is never named as lacking. Correct: online has no English part for that name either.
  - A Chinese part whose text failed is linked, so it is read online by its title and named offline. A language added since is outside `voyage` and read online by the anchor's links, as for English's guides.
- **The anchor for online reads** (:568, `held.get('en') ?? [...held.values()][0]`): for an edition-only guide, the first held part in the reading order. Its links are the anchor's (Wikivoyage's language links are Wikidata's, the same on each page). Only its titles are read, as now.
- **`lacking`, `quiet`, `noLinks`:** unchanged.
- **The tool's description and words:** unchanged. "From English Wikivoyage and from the Wikivoyage of each of the user's languages that has the guide" stays true.
- **Koe's offline `guide`:** the same code.

**The keeper (src/core/pack/keeper.js):**
- `lacking`, `why`, `byItself`: unchanged. Q1 decides only what `voyage` reads as for a pack from before.
- **`estimate`** (`manifest.guides.length` × each lacking edition's guide size): it counts an edition-only guide at an English guide's size. That over-states a 0.4 to 6 KB page at 65 KB, inside the panel's "about". Before the first download, `likelyGuides` (one guide for every two names) stays as it is.
- The `pack.download` event's `guides` count includes both kinds.

**The Offline pack panel (src/ui/offline-pack.js):** `holds()` counts `m.guides.length` and the "Guides:" line lists every title, so "Guides: Big Sur, 中津市." needs no change. No new string, so docs/translating.md is untouched.

**The Trace (src/ui/screens/trace.js:331):** the event's count, unchanged.

**The download's progress:**
- `total` gains each guide of either kind and each linked part, from the generalized links map (section 6). `done` reaches it on every path: a failed anchor text adds the parts it takes with it, as now.
- The labels are "Wikivoyage: みどり市" and "Wikivoyage: 綠市", from `partWords`.
- The names and links lookups stay inside the one "finding the guides" step, as now.

**Keep-old copies:**
- **A failed text:** the old copy stays and the link stays in `also` (as now, via `guideIn`).
- **A failed links lookup from an anchor edition:** the guide keeps its old `also` entry for that edition and its file (the "Its lookup didn't come" branch, keyed by the guide's path as now), and that edition stays out of `voyage`.
- **A failed names lookup:** the old guides of either kind by the unsettled names stay (`join` with the old guide's edition).
- **A stopped download:** `if (!guidesDone)` keeps the old guides of either kind with every file `heldIn` names.

**Removal:**
- A guide no longer named, of either kind, is not in `guides`, so its files are not in `files` and go at the manifest write (`gone`), as now.
- A page that gains an English link becomes English's guide at the next download. Its edition-only files go.
- A language taken off: its edition-only guides are never found again and go with their files.

## 6. The build, step by step (src/core/pack/download.js unless named)

1. **Typedefs** (:33-46):
   - `Guide` gains `edition?: string`: the anchor's edition, none for English's. Its `title`, `path` and `also` are then the anchor's.
   - The `Manifest` comment says how `guides` and `editionOnly` are stored, and what `voyage` covers now.
   - The header comment (:12-21) and the one above `rest` (:402-404) say the new rule. "no link, no guide" goes.
2. **Files:**
   - `guideFile` (:145-149): its doc says the key is English's title or `<edition>:<title>`, with the reason.
   - A module-private `fileIn(g, edition)`: `guideFile(g.edition ? \`${g.edition}:${g.title}\` : g.title, edition)`. The one rule that names a guide's file in an edition, for the writer and for `heldIn`.
   - `heldIn` (:151): `[{ edition: g.edition ?? 'en', title: g.title, path: g.path }, ...g.also.map((a) => ({ ...a, path: fileIn(g, a.edition).path }))]`.
   - Tests build paths with `guideFile('ja:中津市', 'ja')`, not with an export made for them (lesson 2026-11-06).
3. **`readManifest`** (:154-171): `guides` is English's entries then the valid `editionOnly` entries, each with its `edition`. `voyage` follows Q1. Recommended A:

   ```js
   // A pack from before the guides only an edition has kept nothing of what the other editions had alone: read as English alone, as a pack from before editions, so the keeper brings them.
   voyage: Array.isArray(m.voyage) && Array.isArray(m.editionOnly) ? m.voyage.filter((e) => typeof e === 'string') : ['en'],
   ```
4. **The guides pass** (:391-476):
   - **`join(title, names, edition)`:** finds by title and edition (none for English's) in `found`, else adds `{ title, asked, edition? }`.
   - **The translation loop** (:410-426): each page with `en` goes to `translated` as now; each page without it is `join(g.title, g.asked, e)`. The `settled` rule is unchanged.
   - **Old guides kept by unsettled names** (:429): `join(g.title, names, g.edition)`, so each keeps its kind.
   - **`linked` becomes anchor edition → other edition → titles:**
     - For `'en'` (always) and for each edition that anchors a guide in `found`, ask `linksIn(titles of that anchor's guides, from, e)` for each other edition `e` of `others` (never the anchor's own).
     - English's lookups are exactly today's.
     - A failure counts under the anchor's host (`textSource(from)`: `'wikivoyage'` for English, as now).
     - `guidesStuck()` ends the loop, as now.
   - **`voyage.push(e)`:** when `e` was named (as now) and every anchor's lookup into `e` came. Today only English's must come. **What `voyage` means now:** the editions asked by name, and by the links of every guide the pass found, to the pass's end. This is stricter, so an edition left out has its parts read online instead of a missing part read as "none".
   - **`total`:** `found.length` plus, for each guide, the editions its anchor's links name.
   - **The guide loop** (:444-472) runs over `found`, both kinds:
     - `a = g.edition ?? 'en'`; `guideIn(g, a, g.title)` first (it takes the guide and uses `fileIn`).
     - Then each `e` of `others` but `a`, by `linked.get(a)?.get(e)`, with the keep-old branch as now.
     - `guides.push({ ...g, path: fileIn(g, a).path, also })`.
5. **`linksIn`** (:730-747) takes `from` (the anchor's edition) and asks `voyageApi(from)`, naming `voyageWhere(from)` in its failure words. For English, the request and the words are today's.
6. **The manifest write** (:489-495): the in-memory `manifest` keeps the one list (the keeper logs its count). What is written splits it:

   ```js
   const stored = { ...manifest, guides: guides.filter((g) => !g.edition), editionOnly: guides.filter((g) => g.edition) };
   ```
7. **Q2 option 2, if picked** (`namesFor`, :642-663, and `rest`, :405):
   - Read every edition's Wikipedia lists' titles, not English's alone, nearest first as now.
   - Return the names for English (all of them) and the names for the other editions (the plan's names plus the titles of the other editions' lists).
   - `rest` is the latter, those English lacks. English Wikipedia's titles stay English's alone, as now: asking Japanese Wikivoyage by them would find almost nothing.
   - The comment above `fetchParts(todo.filter(isList))` (:347-351) says the guides read every edition's lists.
8. **read.js `Pack.guide`** (:165-189): the order and the filter of section 4, with its doc comment.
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
- **No new name requests** under Q2 option 1.

**A trip named in English** (each place an English page): nothing is asked of the other editions by name, as today, so **+0**.
- A name English lacks goes to the editions already today.
- A page found by an English-spelled name adds its text, plus one links request at k = 2 (rare in Japanese and Chinese, whose titles are in their own scripts).

**A trip named in the traveller's script:** today's requests, plus O + L texts and the links requests above.
- Example: 20 Japanese place names for a reader of Japanese, Chinese and English. If each has a Japanese page and the sample's rate holds (11 of 21 without an English twin), about 10 are Japanese-only; at today's rate about 1 of them links Chinese.
- That is +1 links request and +11 texts, about 12 requests: about 17 s at the download's own figure of about 1.4 s a request (the 1 s gap plus a 0.2 to 0.56 s answer).
- With Japanese alone: +10 texts, about 14 s.

**Q2 option 2 adds name requests.** Each non-English edition's list titles are asked of English, then of each non-English edition in turn while unsettled. Most titles have no Wikivoyage page, so most pass through all of them.
- With D distinct titles per edition: about k(1+k)⌈D/50⌉ requests.
- **About 40 parts** (my estimate for a trip of about 20 stops; D about 600, taking about a quarter of the 800 titles as shared between overlapping parts, also an estimate):
  - k = 1: 24 requests, about 34 s.
  - k = 2: 72 requests, about 1.7 min.
- **A 105-part trip** (D about 1,600 by the same estimate):
  - k = 1: 64 requests, about 1.5 min.
  - k = 2: 192 requests, about 4.5 min. At most 252 with no overlap, about 6 min.
- For scale, today's lists take about 7 min and the second stages about 12 min on the same trip, and Overpass takes hours.
- It also finds more English guides: a Japanese title whose page links English (高山市, Takayama).

**Q1 option A adds one guides pass by itself** for each pack from before the build, at its next look.
- That pass makes today's name and link requests, plus the new texts.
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
- **New, if Q2 option 2:** "an edition's Wikipedia titles near a stop reach its guides English lacks":
  - A stop named "Nakatsu Station" whose Japanese list holds 中津市 gets ja's 中津市.
  - English is asked the title first.
  - English Wikipedia's titles are asked of English alone.
- **Extend :1485 (a names lookup fails):** an old edition-only guide by a name left stays with its files and its link. The "dropped" part also removes an edition-only guide and both its files.
- **New:** "a links lookup from the anchor's edition fails: the guide keeps its link and file, that edition stays out of voyage, the failure names ja.wikivoyage.org, and the next run brings it".
- **Extend :1562 (progress reaches its total):** an edition-only guide whose anchor text fails takes its linked part with it, counted.
- **Extend :996 / :1534 (a stop):** a stop during an edition-only guide's linked part keeps the guide with its link.
- **New:** "a page that gains an English link becomes English's guide at the next download; the edition's own files go".
- **New, stored format:**
  - The JSON on disk has English's in `guides` (byte-compatible) and the rest in `editionOnly`, `[]` for none.
  - An `editionOnly` entry without an edition, or with `en`, is dropped on read.
- **Unchanged and still pinned:**
  - :1394 (台湾, ジョージア, 京都: D1).
  - :1456 (D2 with English links). Add a variant in which neither edition's page has an English link: one Japanese guide.
  - :1432 (京都 list).
  - :1347, :1363, :1379 (Kashmir, Granada, Georgia).
  - :1207 (a pack from before editions).

**test/unit/pack-read.test.js**
- **New:** "a guide only an edition has":
  - Found by a name that led to it, by its own title, or by its linked title (綠市).
  - Read in the editions given, in their order.
  - None while its edition is not given.
- **New:** "a name English's guide was asked by beats an edition's own guide titled so; titles in editions go by the reading order" (two guides with one title in Japanese and Chinese, the reading order deciding).
- **Keep** :219 ("a name is one guide's alone") as pinned; it still passes.

**test/unit/pack-keeper.test.js**
- **New, Q1:** "a pack from before this build with Japanese listed (`voyage` `['en', 'ja']`, no `editionOnly`)":
  - A: it is missing and brings the guides by itself; English's texts and parts are not asked again.
  - B: it reads as whole.
  - Modelled on :214.
- **Hand-written manifests:** under Q1 A, one that stands for a pack of this version and is read for `voyage` gains `editionOnly: []`. pack-read's (:204, :225) don't need it: `Pack.guide` reads no `voyage`. ui-pure's (:1060-1096) don't either: they never pass `readManifest`. plugin-places :1752 and pack-keeper :882 patch a manifest `downloadPack` wrote, which already has it. Packs made by `downloadPack` need nothing.

**test/unit/plugin-places.test.js**
- **New:** 中津市 for ja and en, with the pack offline, with it online (no request) and without it: the Japanese part alone each time, no line.
- **New:** みどり市 for ja, zh and en: both parts from the pack with no request, the same parts online without it.
- **New:** an edition-only guide whose linked part's text failed: read online by 綠市, named offline.
- **New:** Chinese added since the download to a pack with a Japanese-only guide: read online by the Japanese page's link; offline, "Chinese Wikivoyage isn't in the offline pack yet…".
- **Unchanged:** :1697 (台湾), :1714 (Kashmir), :1747.

**test/unit/ui-pure.test.js:** one assertion that a manifest with an edition-only guide says "2 Wikivoyage guides" and "Guides: Big Sur, 中津市."

**test/e2e/pack.spec.js:** a new test, "with Japanese listed, a guide only Japanese Wikivoyage has comes into the pack, counted and named on the panel; Wikivoyage is sent names only".
- **Stand-ins:** extend the route to ja.wikipedia.org, ja.wikivoyage.org and www.wikidata.org (the second stage). ja.wikivoyage answers 中津市 with no `langlinks`, en.wikivoyage answers it missing.
- **Setup:** Japanese listed, as the l10n spec sets languages. A stop named 中津市, or under Q2 option 2 a stop named "Nakatsu Station" whose Japanese list holds 中津市.
- **Expect:** "2 Wikivoyage guides" and "Guides: Big Sur, 中津市."; no position in any ja.wikivoyage request.
- **If the helpers make it short:** also drive one `guide` call through the model stand-in with the context offline, as other specs drive a tool, and read the tool result: "中津市 (Japanese Wikivoyage, offline pack of …)".

**The real-wiki check, for the builder:** repeat the GETs of the table above, spaced, with a generic User-Agent, and record the date. Each should still answer as it did:
- ja names lookup for 中津市|みどり市|京都 (pages without `en`; 京都 a disambiguation page).
- ja `lllang=zh` for みどり市 (綠市, no `continue`).
- en `titles=ja:みどり市` (under `interwiki`).
- zh 綠市's text (non-empty).
- Under Q2 option 2: ja.wikipedia's nearest 20 at 中津駅 (holds 中津市).

**Run:** `npx vitest run` for the five unit files under the 8G cap, then `npm run check` and the pack e2e spec.

## 9. Docs

- **docs/limitations.md:** the deferred entry "A guide only the traveller's edition has is not in the offline pack" goes when this is released (its row closes).
  - Under Q2 option 1 it is replaced by a proposed known limitation (needs an OK):
    - **Heading:** "Offline, a guide only the traveller's edition has comes only for the places the trip names".
    - **Sees:** offline, `guide` has such a guide for the trip's places and the itinerary's stops. One for a place near a stop that the trip doesn't name is read online only: a town whose guide is only in Japanese, reached at 3 of 3 towns by Japanese Wikipedia's titles; 京都駅 at Kyoto Station. English's guides are found by English Wikipedia's titles too, but the editions' own titles are not asked.
    - **Why:** each edition's titles would be asked of English and of each edition in turn, the requests in section 7.
    - **Revisit:** a traveller misses such a guide offline.
  - Under option 2 no entry is needed.
- **README.md :156:** "Offline, a Wikivoyage guide only your own language's edition has (none in English) isn't in the pack yet (planned); online it is read." becomes "Offline, a Wikivoyage guide only your own language's edition has (none in English) is in the pack too, with its pages in your other languages", with "for the places your trip names" under Q2 option 1.
- **docs/superpowers/specs/2026-10-15-annai-design.md:**
  - **:1033** (the pack's guides):
    - "a guide being English's page and its links, so the pack stores one kind of guide" becomes "a guide being a page and its links: English's page, or, for a name English has no page for whose first page in the chain links no English page, that page".
    - "a page with no link to English is no guide, and its name is not passed on" becomes "a page with no link to English is a guide of its own, its links asked of its own Wikivoyage (one request an edition for 50 guides), its files by its edition and title (`ja:<title>`, a form no English title can take), listed in the manifest's `editionOnly` (which an older annai skips), and its name is not passed on".
    - The `voyage` clause gains "and by the links of every guide the pass found". Under Q1 A, it also gains "a pack from before `editionOnly` reads as English alone".
    - Under Q2 option 2, "then English Wikipedia's titles at the stops' parts" gains "and each edition's, asked of English first and of the editions in turn (English's titles of English alone)".
  - **:512** (the guide row's last clause) becomes: "the pack gives one guide for a name, never a part of two (its English title; a name that led to it; or its title in an edition, the editions in the reading order: never without its bracket …); a guide only an edition has counts while that edition is read".
- **docs/superpowers/plans/2026-10-16-m5c-offline-pack.md:** left as it is. It is that build's dated record, and already predates `also` and `voyage`; the editions builds left it too.
- **docs/translating.md:** untouched. No string changes.
- **docs/lessons-full.md and docs/lessons.md** (section 3).
  - **Proposed lesson:** a record of a new kind that an older reader would take for the kind it knows goes where that reader skips it whole, and the new reader merges it back into the one list its callers read. A cache whose last pass couldn't have kept the new kind reads as not having asked for it, so the path that brings what is lacking brings it, with no migration.
  - That sharpens LESSONS.md's line "A reader left installed while its writer moves on takes the fields it knows…" (where a skipped field would change what the record means). That edit is for the main session to propose: agent-rules changes need the user's OK.
- **docs/progress.md:** the main session's row (not this plan's).

## 10. Size

`npm run check` measures the size budget. I did not read scripts/size.mjs (as the brief says).
- **Estimate of the source added:** download.js about +1.6 KiB (the generalized links loop, the split write, `readManifest`'s list and `voyage` rule, `fileIn`, comments); read.js about +0.3 KiB; Q2 option 2 about +0.3 KiB more.
- **In all:** about +2 KiB if the budget counts source bytes, less if it counts compressed bytes.
- **The builder** measures it and raises the budget by what `npm run check` reports, with its reason, as earlier builds did.

## 11. Corners ruled (proposed buckets)

- **The "Sado" shape: Not an issue (proposed).**
  - **The shape:** a name equal to a guide's linked title in a Latin-script edition, which English Wikivoyage has as another page. de and fr "Sado" are linked from ja 佐渡市; en "Sado" redirects to the unlinked Sado Island.
  - **What happens:** level 3 answers the pack's guide (佐渡市 with de Sado) where online English answers Sado Island. Only when "Sado" is not itself a name the download asked; if it was, level 2 gives English's.
  - **Why no entry:** the real case is one island under two Wikidata items, so no wrong place was found. The rule is today's for English guides' linked titles.
  - **Revisit:** a traveller gets another place this way.
- **Languages reordered since the download: Not an issue (proposed).** D2's shape after a reorder (two editions, each with a page for one name) keeps the old order's choice until the next download. It is already so today for names translated through an edition. D2 is still not seen on real pages.
- **A language taken off: as designed.** Its edition-only guides are passed over at once, and their files go at the next download (Pack.articles' rule).
- **An edition page whose English link leads to no English guide** (a disambiguation page or a deleted page): no guide, as today. Language links are Wikidata sitelinks, which follow moves and don't join a place to a disambiguation item. Not an issue.
- **One place reached by two names through two editions** (a Japanese-only page and the Chinese page linking it, each anchored by its own name): two guides with the same two texts. Both answers are right; only the bytes are doubled, in a rare case. Not an issue.
- **A page that gets an English twin later:** the pack's guide answers alone, online too, until the next download (at most a month, as any change on Wikivoyage). Inherent to a snapshot.

## Calls to confirm

1. **The route.** Generalize the guides loop so a guide is an anchor page and its links, the anchor being English's page or the chain's page with no English link. It does not revive the own-guide code the design check's sketch named, and the two-edition gap is closed, not proposed as a limitation.
2. **A list of its own on disk.** `editionOnly`, written on every new manifest, keeps older readers from showing a Japanese text as English's. It is merged into `guides` in memory. `format` stays 1.
3. **File keys `<edition>:<title>`,** relying on the interlanguage prefix, checked on en.wikivoyage (2026-12-15).
4. **`Pack.guide`'s third level goes by the reading order,** for English guides' linked titles too (today: the first guide in the list, with an edition not read counting). An edition-only guide's own title sits after `asked`. Edition-only guides are passed over while their edition isn't read. Today's pinned tests still pass.
5. **`voyage` is stricter:** an edition enters only when every anchor's links into it came, not English's alone.
6. **No code change** in places/index.js, keeper.js or the panel. No new user-facing string.
7. **The estimate is unchanged:** it over-counts an edition-only guide at an English guide's 65 KB.
8. **The four "Not an issue" corners** in section 11, the Sado shape above all.
9. **Against the brief:** under Q1 A a manifest from before the build does not read exactly as now. Its `voyage` reads as English alone; its guides, files and counts read as now.
10. **Q2 is raised, not decided.** It is beyond the brief's shapes. My reading of the evidence (3 towns today, and the English design's five stops at hotels and lodges) is that option 1 would miss most of these guides on a trip whose stops are hotels or English names; that is not measured on a real plan.

## Questions (each changes what gets built)

**Q1. A pack downloaded before this build: should it fetch the new guides by itself?** The main session's call (2026-12-15): A.
- **A (recommended): yes, by reading its `voyage` as English alone** (one line in `readManifest`). This is the rule a pack from before editions already follows ("no `voyage` is English alone").
  - The keeper then says "Download the rest" and brings the guides by itself, by its usual rule (while annai is on screen with the trip open; on Wi-Fi, or on any connection where the browser doesn't say).
  - English's texts and parts are fresh, so they are kept.
  - Until that run: online, an English guide without a part in the traveller's edition costs one links request per call. Offline, such answers end with "Japanese Wikivoyage isn't in the offline pack yet; it comes with the pack's next download".
  - What waits on it: whether the brief's "a manifest from before the build reads exactly as now" holds for `voyage`.
- **B: no, read it exactly as now.**
  - Its edition-only guides come only at its next download for another reason: a month after its oldest part, or a plan change.
  - The panel shows no button meanwhile, because nothing reads as missing. A traveller who downloaded before the update and leaves tomorrow has no way to get them but editing the plan.

**Q2. Which names reach a guide only an edition has?** The main session's call (2026-12-15): option 2.
- **Option 2 (recommended): the trip's places and stops, and each edition's own Wikipedia titles near the stops, as English's guides are found by English Wikipedia's.**
  - **Evidence (2026-12-15):** at 中津市, みどり市 and 杵築市 (a point in each town), the town's Japanese-only guide is among the nearest 20 Japanese Wikipedia titles. At Kyoto Station, 京都駅's Japanese-only guide is too. The English design found the stops' own names (hotels, lodges) reach no guide.
  - **Cost:** the name requests in section 7 (estimates): about 34 s (Japanese) to 1.7 min (Japanese and Chinese) on a 20-stop trip; up to about 4.5 to 6 min on a 105-part trip. About 6 lines of code.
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
- **Which hand-written test manifests need `editionOnly: []`?** Those meant as packs written by this version that read `voyage` (grep `voyage:` in test/unit). Packs made by `downloadPack` need nothing.
- **Does `findGuides` change?** No. Its non-English answer already carries `en` only where a page links English, and `settled` already counts both.
- **Under Q2 option 2, are English Wikipedia's titles asked of the editions?** No. `rest` stays the plan's names plus the other editions' titles that English lacks.
- **Does anything else read `manifest.guides`?** The panel (count, titles), the keeper (estimate, event) and the Trace (count). All are fine with the merged list. Nothing reads `editionOnly` but `readManifest`.
- **The size budget:** raise it in the same commit by what `npm run check` measures, with its reason.

# Translating annai

annai's screens are in English, Japanese (`ja`), Chinese, Simplified (`zh-Hans`) and Chinese, Traditional (`zh-Hant`), with
Taiwan's words. This page is for anyone who translates them, a person or an agent. The design is
[the localization design](superpowers/specs/2026-10-23-localization-design.md); the spec's rule is §14.3.

## Where the words are

- **The English is in the code,** marked where it is used: `` t`Last backup ${when}.` ``, `` tc('screen')`Voice` ``
  (a context, for English that means two things) and `plural(n, '# stamp', '# stamps')`.
- **One translator's file per language:** `l10n/<tag>.tsv`, with the columns `key`, `state`, `en`, `text`, `where`
  and `note`. Edit `text`, `state`, your own `Note:` and a retired row's `retired: …`; the script writes the rest.
- **What ships** is `l10n/<tag>.json`, made from the TSV. Never edit it by hand.
- **annai's official plugins** are in the same files (localization L7): a row keyed `<plugin id>:@<field>` is its manifest's field
  (its name, description, a provider's notes, a model tool's name, a setting's title), and `<plugin id>:<key>` its code's words (`l10n.t`, `l10n.tc`,
  `l10n.plural` and `l10n.both`, or `t` and the rest taken out of `annai.l10n`). Their `where` names the plugin. `npm run strings`
  writes each plugin's words in each language beside annai's catalog, `catalog/l10n/<tag>/<id>.json`; run `npm run catalog`
  after it, which lists each one's hash in `catalog/l10n/<tag>.json`. **What needs no new version:** changing the words of a
  field or message the plugin's released versions have. A phone in that language fetches that one file at its next check, and no
  other phone fetches anything. **What ships with a version:** words for a field or message the code or manifest adds. The one
  file per language serves every version: a phone still on an older version skips the fields its manifest hasn't and keeps the
  rest, and one with an update waiting keeps the words it has until it updates, when the new version's come with it. So never
  drop or change the meaning of a row an older version still uses while that version is in use. When no code says such a
  row any more, set its state to `retired` before `npm run strings` drops it, and put in its note, before any `Note:`, until
  when: `retired: <plugin> <version> says it; delete this row when <version> is out of use`. The script keeps it as it
  is and it ships as an `ok` row does; delete it by hand once that version is out of use. `npm run strings` names each
  official plugin row it drops (not a keyword row, nor one never translated): if a released version still says one, take
  the row back from git (`git diff l10n/`) and set its state to `retired`. A third party's plugin ships its own translations ([docs/plugins.md](plugins.md), "Translations").
- **The glossary,** `l10n/glossary.tsv` (and `glossary.md` to read it), fixes the names of annai's screens and things
  in each language, the names iPhone and Android use for their own settings, and what is never translated.

## The commands

```bash
npm run strings                    # after changing English: new rows, rows carried over, the JSON files
npm run strings -- --review ja     # a language's drafts as a Markdown table
npm run strings -- --check         # what npm run check runs: fails on anything missing or wrong
npm run strings -- --check --glossary-all   # after changing a glossary word: warns on every row, accepted ones too
```

## A row's state

- `new`: no text yet. The check fails until it has one.
- `draft`: a translation nobody has read and accepted yet. When English changes a little, the old translation is
  carried over as a draft, with "English was: …" in its note. **The check fails on such a draft in every language until it
  is rewritten:** write the text for the new English, set the state to `ok` and delete "English was: …" from the note
  (`--review <tag>` prints the notes). A draft with no such note, a new language's first pass, ships as it is. A plugin
  manifest's field (its name, description, a note, a keyword, a setting's title) is the same: its row keeps its key, so a
  changed English is compared with the row's, and a small change is a carried draft, a rewrite `new` (its old `Note:` goes).
- `ok`: read against its English and its place on the screen, and accepted. The check doesn't warn about the
  glossary on an `ok` row: its `Note:` says why it reads as it does.
- `retired`: a row no code says any more that an older version of an official plugin still uses (above, "What ships with a
  version"). annai's own rows aren't retired: each annai build is installed with its own words, which are part of that build,
  so an older annai needs no row a newer one drops, except in one narrow window: a language picked between a release and annai's restart (docs/limitations.md, "A
  language picked between a release and the restart can show the new release's reworded words in English"). The check fails it without its text or its `retired: …` note.
  Once code says its key again with the same English, `npm run strings` makes it `ok`; with changed English it becomes a
  draft or a new row, as any row does. A manifest field's row (keyed by its path) that is retired keeps its path: put new
  words in a new field, not in that path with other English, while the older version is in use. Keyword rows (`@keywords.N`) aren't retired: keywords are a union across versions, so a retired one would
  stay searchable in newer versions (an old phone keeps its English keywords).

**Changing a glossary word:** edit `l10n/glossary.tsv` (and `glossary.md`), then run
`npm run strings -- --check --glossary-all`. It warns on every row that names the term without the new word, the
accepted ones too; fix each, or say in its `Note:` why it keeps another word.

Whoever changes English writes the drafts for every language in the same commit. A row is marked `ok` only by
someone who has read it in place: the `where` column says where it is used.

## How to write

- **Plain words,** as annai's English is. What a button does, said the way a phone says it; the glossary has the
  phones' own words ("ホーム画面に追加", "添加到主屏幕").
- **Japanese and Chinese: read the guide first.** Every draft in `ja`, `zh-Hans` and `zh-Hant` follows
  `l10n/ja-style.md` or `l10n/zh-style.md` and the glossary (`l10n/glossary.tsv`): a line is written as a native app
  would say it, not translated from the English (few pronouns, the words each language's phones use).
- **Meaning first.** Anything about losing data (erase, remove, restore, replace, backups), money (costs, spend
  limits, "free"), trust (plugin installs, "full access", keys, passphrases) or what leaves the phone must say
  exactly what the English says.
- **Shiori is "she".** Shiori, Koe and Kokoro keep their Latin names everywhere; the welcome explains 声 and 心.
  annai, brand names and protocol names (MCP, GPS) stay as written.
- **Placeholders:** keep every `{0}`, `{1}` …, in whatever order the sentence needs. A plural's `#` is the number,
  already formatted. Each language gives only its own plural forms (Japanese and Chinese have one, `other`).
- **A button quoted in a sentence** is written as the button says it.
- **Whole sentences only.** If a message can't be translated whole (it is glued from parts, or capitalised in
  code), say so in a `Note:` and ask for the code to change, rather than working around it.
- **A back link's arrow** is drawn by the code (`crumb()`), apart from its label: don't write "←" in a message.
- Keep a `Note:` for any choice that isn't obvious. The user may change wording later, and the note says why.

## What is not translated

- **What models read** stays English: instructions, tool descriptions and results, `[annai]` lines, the now block.
  The code marks these `/* en */`. In a plugin, so do a search provider's `why`, a refusal a backup hold keeps (its `shown`
  is the translation), and a reply a model reads (Gemini's safety refusal).
- **A third party's plugin name** stays as written (decision 10); annai's own descriptive names are translated.
- **Raw requests, responses and schema errors** on the developer screens stay English, marked `lang="en"`.
- **What Shiori is told** when the screens aren't English is one line made from the glossary: the 30 names a traveller
  is likeliest to be pointed to (`TOLD` in `scripts/strings.mjs`: "Settings (設定), Models (モデル), …"), so she names a
  screen as the user sees it. A change to those rows changes that line, and so every user's cached prompt once; keep
  the line under 300 tokens.

## A new language

A language is added to `l10n/languages.json` as `experimental`: it is offered only under Settings → Experimental →
Unfinished translations. It becomes `shipped` once someone who reads the language has reviewed every row. Japanese
and Chinese were reviewed by Opus, at the user's word (2026-10-26).

**Traditional Chinese** (`zh-Hant`, 2026-10-28) started from the Simplified catalog, converted by OpenCC's `s2twp`
(Simplified to Taiwan, with phrases; `opencc-js`, run once outside the repo), then given Taiwan's words where the
converter left the mainland's (透過, 傳送, 供應商, 網址, 權杖, 存取, 重新啟動, 行事曆…) and 「」 for quotes. There is one
Traditional catalog, with Taiwan's words: a phone set to Hong Kong, Macau or Cantonese gets it too (the user's choice). Its
glossary column follows Taiwan's iPhone (加入主畫面, 分享, 隱私權與安全性). Opus reviewed every row against its English
and its place, with Taiwan's usage as the standard, and it shipped (2026-10-28).

Look at the screens in the language before marking rows `ok`: choose it under Settings → Languages, or
set `localStorage['annai.ui']` to its tag. The phone-fit test (`test/e2e/phone-fit.spec.js`) runs every screen at
320 and 420 px in each shipped language.

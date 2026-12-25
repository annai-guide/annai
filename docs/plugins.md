# Writing an annai plugin

This guide covers the plugin interface as it is built today: plugin API version 2 (version 1 plus `annai.l10n` and `helpers.addressShown`; annai accepts a plugin that says either). The full design is in the spec, [§5 Plugin system](superpowers/specs/2026-10-15-annai-design.md#5-plugin-system). The interface grows with later milestones, and this guide grows with it.

A code plugin is trusted fully. It runs on annai's own page, with the same powers as annai's built-in parts, and the install screen tells the user so (spec §5.1): for yours, as for any that isn't annai's own, that it can read every key saved in annai and send it anywhere, naming whose keys are saved now ("now your keys for Google Gemini and Jina"), with **Install anyway**. An update that brings code to a package that had none asks the same way, with **Update anyway**.

## The package

A package is one of two kinds:

- **A skill**, in the open [Agent Skills](https://agentskills.io/specification) format: a folder with `SKILL.md`, and optional `references/`, `assets/` and `scripts/` (annai never runs scripts). No `annai-plugin.json` is needed. See "Skills" below.
- **A plugin**: a folder or a zip with `annai-plugin.json` at its top, either directly or inside one top folder. It may have code (an `entry` module), and it may bring skills, personalities and a model provider's description without any code. A plugin without code is **data only**: it can't run anything, and its install screen has no full-access warning.

A plugin's manifest:

```json
{
  "id": "hello",
  "name": "Hello checks",
  "version": "1.0.0",
  "api": 1,
  "entry": "index.js",
  "description": "/hello/*.json files in a trip need a greeting."
}
```

- **Required fields:**
  - `id`: lowercase letters, digits, `.`, `_` and `-`, 2 to 64 characters, starting with a letter or digit.
  - `name`: up to 80 characters.
  - `version`: semantic, like `1.0.0`.
  - `api`: the plugin API it was made for: `1`, or `2` if it uses anything API 2 added: `annai.l10n` (see Translations) and `annai.helpers.addressShown`. annai runs its own API and every older one; a plugin made for a newer one is refused, naming it, so an older annai never runs a plugin without the API it needs.
- **Optional fields:**
  - `description` (up to 500 characters), `author`, `homepage`.
  - `entry`: an ES module inside the package, ending in `.js` or `.mjs`.
  - `skills`: skill folders in the package, each holding a `SKILL.md` (`"."` is the package's top).
  - `personalities`: Markdown files, each a personality named by its file (`ranger.md` is "ranger"). Settings → Shiori offers them; Add makes a copy the user owns.
  - `provider`: a model provider's description, inline. See "Model providers" below.
  - `search`: a search provider's description, inline: its `id`, `kind`, `origins` and key. See "Search providers" below.
  - `requires`: the plugins yours needs, `[{ "id": "chat-completions", "version": "^0" }, { "id": "acme-proto", "version": "^2", "homepage": "https://…" }]`, at most 10. A range is `^N`, the same major; for a protocol plugin the major is its interface version. annai's own come with yours from its catalog; a third party's must be installed first, and the install stops naming it, with its `homepage` (https). A package can't require itself.
  - `category`: `providers`, `speech`, `backup`, `tools`, `skills` or `developer`, the kind it is listed under on the Add screen and in Settings → Plugins (Model providers, Voices and transcription, Backup places, Tools and MCP, Skills and personalities, Developer). When absent it is worked out: a provider with chat is `providers`, one with speech only `speech`, a backup place's plugin `backup`, a protocol `developer`, skills or personalities without code `skills`, other code `tools`.
  - `keywords`: up to 20 other names it is searched by, 1 to 40 characters each, written as they are shown (`["Unsloth", "LM Studio"]`). They aren't hidden: a row found by a keyword says so, "Also for: LM Studio". A name match ranks above a keyword match, so a plugin made for LM Studio comes before one that lists it as a keyword. Give the names of things your plugin also serves (a server built on the one you describe, a product's other spelling), not words for what it does: its description and its abilities are searched too.
  - `featured`: a sentence of up to 200 characters for the one-tap start on Models and the welcome. It counts only in annai's own catalog: a third party's is ignored.
  - `catchAll`: `true` for a provider of any address (annai's Custom provider), listed after the others when the Add screen is browsed.
  - `replaces`: up to 20 names your plugin registers and means to replace, such as `["weather", "avatar"]`: a tool, a component, a skill, a personality, a card type or a search provider, by its bare name. The install screen asks the user (see "Names and conflicts").
  - `templates` (endpoint templates, before providers) is refused: "Endpoint templates were replaced by `provider`".
  - `files`: every other file of the package, such as modules your entry imports. annai needs it only to install the package from an address (see "Installing"). A module you leave out isn't there once installed from an address, and the plugin won't start; the error is the browser's own, and it names your entry file, not the missing module (Chrome: "Failed to fetch dynamically imported module: …/index.js"; Safari names no file at all: "Importing a module script failed.").
  - `settings`: a JSON Schema object; annai draws a form from it on your plugin's page in Settings → Plugins. See "Settings" below.
  - `language`: the language your plugin's own words are written in, as a language tag (`ja`); English when absent.
  - `l10n`: the translations your package has, by tag (`["ja", "zh-Hans"]`), each a file `l10n/<tag>.json`. See "Translations" below.
- **Size:** a package may unpack to at most 64 MiB.

annai copies the package into its own storage, so the plugin works offline, and serves its files at `/plugins/<id>/…`. Relative imports between a plugin's own modules therefore just work. A package's files keep no history: installing it again replaces them.

A package's id is one name space with every other package: a skill is installed under its own name. The id of one of annai's own plugins (any in its catalog) can't be taken by a package from a file or an address: "annai's own plugin uses this name". Names inside a package (a tool, a skill, a component) can be shared: see "Names and conflicts".

## The entry module

The entry exports `activate(annai)`. It may return a cleanup function, which annai calls when the plugin stops: turned off, switched off after repeated errors (below), updated or uninstalled; it also calls it when the start fails after `activate` returned it (a skill folder the package names has no `SKILL.md`, say).

```js
export function activate(annai) {
  return annai.schemas.register({ scope: 'trip', pattern: '/hello/*.json', schema: { type: 'object', required: ['greeting'] } });
}
```

- Your module's load and `activate` together must finish within 10 seconds, so don't make either wait on the network (a top-level `await` counts toward the 10 seconds): `annai.net.fetch` has no time limit of its own, and on a weak link a request can outlast those 10 seconds. Start such a request without waiting for it. A model call (`annai.llm`, `annai.llm.decide`) is the same: it waits until every plugin's start at that launch has ended, yours included, so one you wait for in `activate` is given up at the 10 seconds at every launch; start it without waiting for it (once every start of the launch has ended it no longer waits for them, but it is a request like any other). The 10 seconds end only a start that waits: a load or `activate` that runs on without yielding (a loop that never awaits) holds annai's page, as any code of yours does while it runs, so the page stops responding, no card comes, and it happens again at each launch while your plugin is on. A module whose load ends after the 10 seconds never runs `activate`; for one that began in time and ends after them, by returning or by throwing, its registrations are taken down at the 10 seconds, and the cleanup it returned, if any, is called when it ends. A start of your plugin meanwhile (turned on again, or installed again with the same files) waits for that, within its own 10 seconds, so two `activate`s of your plugin never run at once; if its load or `activate` never ends, each later start fails at its 10 seconds, until annai starts again. Once a start is over (it failed, its 10 seconds ran out, or your plugin stopped: turned off, switched off after repeated errors, updated or removed), that start's `annai` register calls (`annai.register`, `schemas.register`, `tools.register`, `hooks.on`, `providers.register`, `providers.setup`, `storage.register` and the `ui` calls that add to the screens) reach nothing, quietly, each still returning its function (one annai refuses as malformed still throws), so a late `activate`, a timer or a tool call still running adds nothing back. Its other calls still work, `settings.set`, `secrets.set` and `events.append` among them, so stop your timers and requests in your cleanup. Once your plugin is being removed, its `settings.set`, `secrets.set` and `events.append('sys', …)` write nothing, quietly (each resolves with nothing; see "Installing, updating, removing"). Turned off while it starts, your plugin ends stopped: once `activate` returns, the cleanup it returned, if any, is called, and the plugin doesn't run; turned on again meanwhile, it starts anew once that has ended.
- At a launch, installed plugins start side by side (annai's own built-ins start one after another before them), each within its own 10 seconds, so one that waits holds no other, and your `activate` can't count on another plugin's registrations being there yet (`annai.searchProviders()` in it lists what has been registered so far by any plugin, its own included, a start still under way included; a start given up takes its registrations down); what each registers is still kept in a fixed order ("Names and conflicts").
- A start that fails (your module doesn't load or throws as it loads, a skill folder it names has no `SKILL.md`, `activate` throws or rejects, the 10 seconds run out) is that launch's: your plugin isn't running, the card says it didn't start, with the reason, at each launch it fails, and annai tries it again at the next launch (where a service worker exists but none holds the page, the reload card says so instead, naming the enabled plugins that can't start on this page). A start's failure is never counted, in a launch or in a run of annai (however often it fails to start, at a launch or after a setup tap, an install, an update or a turn-on, the plugin stays on): annai never turns a plugin off for not starting. No failure writes your plugin's on/off switch: only the user's own acts do (Settings → Plugins, an install of your plugin, an install or an update of a plugin that needs yours, a restore, and for annai's own plugins a tap that needs what they provide, such as adding a model).
- Outside an endpoint type's calls (those count by where they fail: "Protocols (endpoint types)", "Errors"), only a crash counts against your plugin (bar a trigger type's `validate`, `start` and `next`, which count nothing, a crash too: below): a `TypeError`, `ReferenceError`, `RangeError`, `SyntaxError`, `EvalError` or `URIError`; a `DOMException` named `SyntaxError`, `InvalidCharacterError`, `DataCloneError`, `HierarchyRequestError` or `IndexSizeError`; a value thrown that isn't an `Error` (bar a browser `Event` with no words, below). The same rule holds wherever annai runs your code once it has started: a tool ("Tools Shiori uses"), a hook, a drawing, a dock action, a component, an avatar, a provider's `list`, `headers` and sign-in, and a live session's code (with its own rule under "Realtime voice protocols"). Three parts count more: a component's `create()` that returns no `el` (an avatar's without `setState` or `setLevel` too; annai's own is used then), a provider's panel that returns neither null nor an element (see "Model providers with code"), and a provider's `classify`, whose throw that is no crash counts as its call's failure.
- What counts nothing: the browser's own fetch failure, in the engines' own sentences (listed in "Errors are answers" under "Tools Shiori uses"); a browser `Event` with no words that your code rejects with (an image, a script, a socket or an XHR that wouldn't load, as `img.onerror = reject` hands you) in a tool, a hook, a drawing and the like, or in a `run` type's call (an endpoint type's own call counts by where its failure happened), which the log and Shiori read as what it was fired at and its type ("HTMLImageElement error event"; an `ErrorEvent` counts, with its message, empty or not); an invalid address (a `TypeError` in the engine's whole sentence for one, as in "Errors are answers"); the device offline (what `annai.net.fetch` throws); `annai.llm` or `annai.llm.decide` with no model to reach; any other `DOMException` (a stop, a time limit, a full phone); a time limit of yours; a plain `Error` you throw in your own words (a `TypeError` or a `ReferenceError` counts, whatever its words, bar the browser's fetch and address sentences named under "Errors are answers"); a start (a crash in it included); the 10 seconds running out. Returns annai can't use are no failure, bar a component's and a panel's: a provider's `list` that gives no array (the protocol's list answers, one `plugin.error` line says what yours gave, and the call doesn't end a run either), `headers` that give no object (no header is added), a `classify` answer that isn't a kind annai knows (the protocol's reading is used), list items with no `providerId` and header values that aren't strings (left out). Any other error counts nothing, neither as a failure nor as the end of a run of them.
- A plugin whose code crashes three times in a row, with no call of it annai made returning in between (a photo upload that works, and a `list` that gives no array, don't count as one), is switched off, with a card saying why, until the user turns it back on or annai starts again (spec §5.5).
- Every error annai catches from your code in a start, a hook, a drawing, a dock action, a component, an avatar or a live session (a trigger type's `validate`, `start` and `next` are told below) is recorded as a `plugin.error` event (a `ProviderError` your live code throws, or that `ready` rejects with, is the session's own answer and is kept nowhere; a `ProviderError` that a promise your handler or a driver's method returns rejects with is a Trace line (a crash it rejects with counts)), with a count when it is a crash, or a component's or a panel's wrong return, outside a start (none once the plugin is switched off), and none otherwise, and never stops annai. A provider's `list`, `headers` and sign-in are recorded when they crash, and a `list` that gives no array as a line saying what it gave; a throw of its `classify` is recorded as its call's failure ("Errors" under "Protocols (endpoint types)"). A provider's `headers` that throws any other error (your own words) is recorded too, as a line with no count, and fails only the model it was asked for ("Model providers with code"). A tool's error is its answer: Shiori sees it, and it is in the call's trace; a crash of a tool, of a trigger's check (spec §5.4) or of a backup place's call is a counted `plugin.error` line too. A throw of a trigger type's `validate`, `start` or `next`, a crash included, never counts and is no `plugin.error` line: as a plain error of its `check` is, it is noted in the watch's conversation, once in a run of annai for each watch and step (`validate`, `start`, `next`, `check`), whatever its words, as `The watch for "<its reminder, briefly>" ran into a problem: <your words>` (in the Trace, under Errors, as `The <type> watch <id> hit an error in its trigger: <your words>`). A watch whose `validate` throws doesn't fire; one whose `next` throws is looked at every minute while annai is on screen, so it comes within a minute of its time. A start's error from the package's own files (a skill folder with no `SKILL.md`) is on its card only. One that repeats is written once: a line the same as your plugin's last one (the same part, the same words, and for a crash the same count, which starts again after a call that works) isn't written again, until another line of your plugin's comes between, the user turns it back on, or annai starts again. Of these `plugin.error` lines, words that change from call to call, or two errors that take turns, are a line each (a trigger's notes, above, are not: one for each watch and step).

## What `annai` gives you

| | |
|---|---|
| `annai.id` | your plugin's id |
| `annai.register(kind, item)` | adds something to the registry; returns a function that removes it. A kind with a call of its own isn't added this way, so its checks always run: tools, protocols, backup places, schemas, hooks, the UI's (`ui:…`), and a model provider's description and setup, which annai makes from your manifest and `annai.providers.setup`. |
| `annai.schemas.register({ scope, pattern, schema })` | a JSON Schema that files at matching paths must pass. An invalid write is refused, and the refusal says why. |
| `annai.tools.register(tool)` | a tool: a name (letters, digits, `_` and `-`, up to 64), a description, an input JSON Schema and `run(input, call)` (spec §5.4). `call` has `trip` (the open trip's scope, or null), `signal` (stop when it aborts: the user stopped Shiori, or the call passed its 150-second limit), `model` (the model that called it) and `fetch` (traced). Errors become results Shiori sees. Every tool can be switched off in Settings → Tools. |
| `annai.events.append(scope, type, data, keep?)` | appends an entry to a scope's log, signed `plugin:<id>`. `keep = { texts: [[name, text]], blobs: [{ bytes, type }] }` stores content and names it in the entry's refs; long texts are kept that way, short ones go in `data`. A blob given as `{ hash, type }` must be content that scope already has (spec §4.1); another's is refused as not stored. A blob given with `bytes` (a `Uint8Array`; an `ArrayBuffer`, or a string kept as UTF-8, also does) is kept as those bytes, under their hash; a `hash` given beside them must be that hash. Anything else is refused. Only 64-hex SHA-256 fingerprints name content, in `refs`, `data.old` or `data.new`: `{ old: 'Tokyo', new: 'Kyoto' }` names none. Returns the entry (nothing, for the system log, once your plugin is being removed: "The entry module"). |
| `annai.files` | the files of every scope: `read`, `readText`, `readJSON`, `list`, `write`, `patch`, `delete`, `history`, `restore` |
| `annai.providers.register(type)` | an endpoint type (spec §9.1): `build()` and `read()` for an HTTP protocol annai sends for you, or `run()` for one that makes its own requests (or none: annai sends nothing for it); see "Protocols (endpoint types)" below |
| `annai.providers.setup(setup)` | a provider plugin's own setup and quirks, once: see "Model providers with code" below |
| `annai.storage.register(type)` | a kind of place to back up to (spec §12.4); see "Backup places" below |
| `annai.l10n` | your words in the screens' language: `t`, `tc`, `plural`, `both`, `lang`, `dir` and annai's formats. See "Translations" below. |
| `annai.helpers` | `sse` (server-sent events from a response body), `parsePartialJSON`, `ProviderError`, `errorFromResponse(status, body, headers?)` (a `ProviderError` for an error answer: its message the provider's own words as sent, from a JSON `error.message`, `message` or a string `error` (the first item, when the body is a list, as Google's APIs send one), else from the body's text, cut at a word to at most 500 characters of the JSON's and 300 of the text, or `HTTP <status>` when it sent none or when the first word is longer than the cut; its kind read first from the status and, where the status doesn't say, from those same first 500 or 300 characters, so a cue past them, or across the cut, is not read (a 400's `"reason": "API_KEY_INVALID"` is read from the whole body); the cut never ends inside a word, so a key or a token in it is whole or not there (an address's password may hold white space, and a cut can leave part of it); the words are not blanked, so blank them with `annai.secrets.blank` before you show or keep them, as annai does on its own screens and in its log), `retry`, `tsv(header, rows)` (TSV for the model, spec §4.7), `mergePatch(target, patch, { append, keepNull })` (JSON Merge Patch, returning the merged value without changing its inputs; `append`: a key ending in `+` appends to a list, a null there nothing; `keepNull`: a null is kept, not a removal), `TargetError`, `readAnswer`, `xml` and `backupFiles` (see "Backup places"), `zip` (`ZipReader`, `ZipWriter`: annai's own zip), `addressProblem(url)` (why annai wouldn't send a key to an address, or null: it must be https, or http only for `localhost` or `127.0.0.1`, with no name or password before an `@`; in English, for a model and the log), `addressShown(url)` (the same in the screens' words; API 2), `base64` (`encode(bytes)`, `decode(text)`), `g711` (`pcmToUlaw`, `ulawToPcm`, `pcmToAlaw`, `alawToPcm`: 16-bit PCM in an `Int16Array` to and from G.711's bytes), `wav` (`encode(pcm, rate)`: 16-bit mono PCM as a WAV file; `decode(bytes)`: a 16-bit WAV file's first channel, `{ pcm, rate }`) |
| `annai.secrets.get(name)`, `.set(name, value)` | your plugin's own secrets, such as an API key; `get` gives null for one that isn't set. Never put them in files or log entries. |
| `annai.secrets.blank(value)` | a copy of a value (a string, or objects and lists of them, however deep) with every secret annai keeps, any plugin's or provider's, and anything shaped like a credential (for example a Bearer value of 8 or more characters holding a digit, or a JWT; a Basic user:password value; an AWS signature header, or a signed address's signature, credential and token; the name and password written in an address, `https://name:password@`, in the characters listed under "What your plugin hands annai" below, with the limits in [limitations](limitations.md), "An address's name and password are blanked only in their plain written form"; a name alone, `https://name@`, too, when it is letters, digits and `_ . ~ - %`) blanked as `«key»` in every string and every object key; a string that could still show one is replaced by a note. It is what annai's own cards and errors show. Use it on anything you send or show beyond annai. It reads every secret annai keeps at each call, so call it once for a batch, not once per string. It **rejects** when they can't be read (the database closed under it, as an iPhone's can), rather than give back text it couldn't check: send nothing then, and try again later. |
| `annai.llm(role, request)` | a model call through a role (`main`, `utility`, `decide`), with fallback; returns the reply. It is in the trace, tagged `plugin:<id>`. Don't await it in an `activate()` (see "The entry module"). |
| `annai.llm.decide({ prompt, options, threshold? })` | a quick decision (spec §9.7): `{ optionId: probability }`. Don't await it in an `activate()` either. |
| `annai.wake(reason)` | wakes Shiori, with the reason she sees, in the conversation that is open when you call it: if the traveller opens another before she gets to it, it is written into the first and she answers it when that is opened again. Quiet hours and the per-hour limit apply (spec §6.6). |
| `annai.net.fetch(url, init?)` | a web request, recorded in the trace without any secret annai keeps |
| `annai.ui.card({ title, body, tone?, actions? })`, `annai.ui.toast(text)` | a system card or a toast. These are never in Shiori's voice. They carry your words' language when it isn't the screens'. |
| `annai.ui.slot(slot, item)`, `annai.ui.cardType(item)`, `annai.ui.component(name, impl)`, `annai.ui.screen(item)`, `annai.ui.theme(file)` | what your plugin adds to annai's screens: see "The UI" below. Each returns a function that removes it. |
| `annai.hooks.on(fn, { types? })` | follows the log: see "Following the log" below |
| `annai.cache.state()` | the prefix cache of the model Shiori used last: `{ modelId, ttlMs, expiresAt, warm }`, or null (spec §6.4) |
| `annai.settings.get()`, `.set(changes)` | your plugin's own settings, a JSON object (merge patch to change); a key nothing is saved for has your schema's `default` |
| `annai.searchProviders()`, `await annai.searchProvidersAsync()` | the search providers in the order `web_search` tries them: the user's list (Settings → Tools → Search), then keyed ones, the free ones and the knowledge floor, less those the user switched off. The quick one answers as of annai's last read of the settings; the async one reads them now. |
| `annai.register('skill', { name, description, text, files?, read? })` | a skill: Shiori sees its name and description, and loads the text with the `skill` tool. `text` is a string or a function returning one; `files()` lists its other files, and `read(file)` gives `{ bytes, type }` or null. A name another plugin or annai has isn't used until the user chooses yours (see "Names and conflicts"). Skills in a package's `skills` don't need this. |
| `annai.register('search', { id, name, kind?, ready?(), search(query, { fetch, signal, limit }) })` | a search provider for `web_search`: see "Search providers" below |
| `annai.register('pdf-pages', { id, pages(bytes, { from, max, edge, signal }) })` | draws a PDF's pages as pictures, for a model that sees photos but reads no PDFs and for a PDF's preview: see "PDF pages" below |

What your plugin hands annai for Shiori or the log is blanked of every key annai keeps and of anything shaped like a credential, each as `«key»`, as `annai.secrets.blank` blanks them: a tool's text, a search provider's rows, a wake's reason, and a log entry's `data` (kept as plain data, a `Date` as its ISO text; its object keys blanked too while annai can read its keys) and texts. A key annai keeps is one of 8 characters or more, blanked as it is or encoded once or twice (an address inside another address's parameter). A text that could still show one, read through up to four decodings, is a note instead, and so is each such text while annai can't read its keys. The data of photos and documents and a log entry's blobs pass as they are, and so do a log entry's `type` and its text names as given; but of a tool's result only its text, its photos and document (each its `mediaType` with `data` or `hash`) and `isError` are kept, never a picture's or document's `path` or `name`, `heard` or `endTurn`. It catches a key your service repeats; it is no reason to put one there. Not blanked: a trigger's firing text, fallback and place, what your plugin writes to files or keeps as blobs (kept as written), and a credential annai doesn't keep unless it has a Basic `user:pass` shape, a Bearer value of 8 or more characters with a digit or a JWT, or is an address's name and password in its plain written form (`https://name:password@`, in the characters RFC 3986 allows there, a raw `@`, and `#` and `^` in a password; a name alone, `https://name@`, only in letters, digits and `_ . ~ - %`). An address's name and password in any other form are not blanked: for example a password holding white space, a slash or a `?`, an address with no slashes after its scheme, and one with no scheme at all (the full list is in [limitations](limitations.md), "An address's name and password are blanked only in their plain written form").

Every file write goes through one function. It keeps the old version and adds an entry to the log, so anything a plugin changes can be seen in the trace and undone (spec §4.2).

## Skills

A skill is instructions for Shiori, for a kind of situation: planning a hike, reading a tide table. annai reads `SKILL.md` in the Agent Skills format:

```markdown
---
name: tide-pools
description: When the user asks about tide pools - how to read a tide table, and when the pools are safe to visit.
license: CC-BY-4.0
metadata:
  author: Example Trails
  version: "1.2"
---
# Tide pools

Pools are safest from an hour before low tide until low tide. Read [the safety notes](references/safety.md) first.
```

- **The name** is 1 to 64 lowercase letters, digits and dashes, not starting or ending with a dash, without two in a row. **The description** is at most 1024 characters: say what the skill is for and when Shiori should use it, because that is all she sees until she loads it.
- **Only the name and description sit in Shiori's context.** She loads the body with `skill({ name })`, which also lists the skill's other files, and reads one with `skill({ name, file: "references/safety.md" })`: text comes back as text, a PNG, JPEG, WebP or GIF up to 5 MB as an image, anything else described.
- **`scripts/` are never run.** Shiori may read a script as text.
- **The front matter** is read by a small parser of annai's own: `key: value` (plain, quoted), `|` and `>` blocks, comments, a one-level `metadata:` map and a list (`allowed-tools`). Other YAML is skipped.
- **A skill installed or removed** shows in Shiori's context at her next wake.
- **What a skill says is the user's responsibility,** as anything they bring in is (spec §2). annai's install screen says so.

## Installing, updating, removing

- **From a file:** Settings → Plugins → Add, then Install from a file at the foot of the Add screen: a zip, or a `SKILL.md` on its own.
- **From an address:** the Add screen's Address of a plugin or skill. The address holds one of:
  - a zip file, whatever its name;
  - an `annai-plugin.json`: annai fetches the files it names (`entry`, each skill's `SKILL.md`, `personalities`, and `files`), relative to it;
  - a `SKILL.md`: annai fetches the files its links point to inside the skill's folder.

  The site must let web apps read it (GitHub's raw files do; a `github.com/…/blob/…` page is read from there). At most 200 files and 64 MB. A key in the address (a path segment or a query value that looks like one) is kept in a secret of annai's own, apart from your plugin's `annai.secrets`, which annai uses to look for updates; the address is shown and kept everywhere else with `«key»` in its place. An address with a name and password before an `@` is refused.
- **From annai's catalog:** the Add screen lists annai's own plugins and what is installed, yours among them, searched by name, `keywords` and description (see "The package"). A model provider is added there, which makes the provider too: Settings → Models → Add a provider opens it on model providers. Only annai's catalog and installed plugins are listed; a plugin of yours is found there once installed from its address.
- **The install screen** comes first, for a file or an address: what the package is, where it came from, what it brings, what it needs ("It needs: Chat Completions (from annai, installed with it)"), and what it replaces (see "Names and conflicts"). Over an installed package of its id, it says which version is there. When that one came from another place (another address, or a file over an address), it says so, with **Install, keep its settings and keys** (its settings, keys and the user's choices for its names go to the new one) and **Install fresh** (they are removed with the install, in its one write: if that fails, they stay; the providers made from the old one go too, as Remove takes them, each with its key, its models and their places in roles, and the screen names them). A package with code says, in the spec's words, "This plugin gets full access to your trips and API keys." A provider says where keys go, by origin: "Keys you give this provider are sent to https://llm.example." Install stays off while a requirement can't be had (a third party's not installed, or one the user switched off).
- **Requirements** are installed with your plugin, all or nothing: if a download fails or the connection drops, nothing stays half-installed. For a package not installed yet that goes all the way: its requirements, its own write and its start go in together, or none does, because annai can take a new package out whole (each taken out is a `plugin.remove` line in Trace by `system`, annai, not the user; on a full phone, where the store can refuse even the deletes, a requirement, or the plugin itself, it couldn't take out stays installed). Over an installed package of its id, the requirements are installed and started first, all of them or none (one whose new code replaces code that already ran is installed and starts with the next start of annai), and your plugin's own write follows: that write replaces files that keep no history, so it can't be taken back and nothing is undone around it; if it fails your plugin stays as it was and the requirements stay installed, and the install tapped again finishes the job. Then your plugin starts as after an install without requirements: a start that fails says it "was installed, but it didn't start" (one annai switched off after errors stays off: Turn on does that), and new code of yours, or of a requirement, that waits for annai's next start shows the card to restart annai. That a requirement can stay when the plugin's own write fails is a known limitation ([limitations](limitations.md), "A requirement fetched for a plugin can stay when the plugin's own write fails"). A plugin the user switched off is never switched on for yours: the install stops and says how.
- **Updates:** a package installed from an address is checked there when annai starts, when it comes back to the screen at most once a day (so your site isn't asked at every return), and on Check now in Settings → Updates; a changed package (its files, not just its version) is offered on a card, in Settings → Updates and in Settings → Plugins, by the name it is installed under and its address ("Tides (tides.example/annai-plugin.json) 1.0.0 → 1.1.0"): a name your new version changes shows once it is installed. Nothing changes until the user taps Update. An update that brings something new (code where there was none, new skills or personalities, or a provider that sends keys to a new origin: scheme, host and port) lists it and asks again, with the full-trust words for new code; those and a new origin come first, your skills' own words last. What an update now requires is installed and started on Update first, all of them or none (one that can't be had, or doesn't start, stops the update before anything of your plugin changes; one whose new code replaces code that already ran starts with the next start of annai), and the update's own write is the last step. That write replaces files that keep no history, so it can't be taken back and nothing is undone around it: if it fails, your plugin stays as it was, running if it was, and the requirements stay installed (running, unless their new code waits for a restart); Update tapped again finishes the job. Your plugin's own start comes after its write, and is the launch's like any start: one that fails leaves the update and its requirements in place, and a card of its own says it "was updated, but it didn't start", and why; when your new code, or a requirement's, waits for annai's next start, the card says so, with Restart now (a requirement's endpoint types are gone until then). An update of yours from an address, or an install over it, is not refused for an installed plugin that needs yours in a range it leaves (a known limitation: [limitations](limitations.md), "A third party's update, or an install over an installed plugin, isn't checked against the plugins that need it, and annai's own updates that must go together are refused one by one"; only an Update of annai's own plugin, on its card in Settings → Updates or on its page in Settings → Plugins, is refused, naming the plugin that needs the old version): update yours, then the plugin that needs it. A plugin that needs yours may fail until it is updated. An update from an address doesn't turn on the updated plugin itself when annai switched it off after errors, with or without a new requirement (a requirement annai switched off starts again on the Update tap); Turn on does. Code that already ran runs the new version from the next start. The update's own write is one write: its files, its record and the address it came from (its keys, in a secret of annai's) together. Your plugin stops for it (its cleanup called) only once that has landed: an update whose write fails (a write the store refuses, say on a full phone) leaves it as it was (running, if it was), with its address and keys as they were. A package whose address has a key that isn't kept on this phone (a backup restored without its keys) can't be checked: Settings → Updates says so, as does Update, and the package is installed again from its address.
- **Removing** removes everything the package stored: its files, its settings (`annai.settings`), its secrets (`annai.secrets`), the address it was installed from with its keys, its tools' switches, the places it gave search providers, the choices naming it, and every entry signed `plugin:<id>` in the system log: what it appended there with `annai.events.append('sys', …)`, plain lines as well as those that keep content, and the `plugin.error` lines annai wrote of it; what it sets with `settings.set` or `secrets.set`, or appends to the system log with `events.append`, once the removal has begun is dropped, quietly (`annai.files` is the whole workspace and isn't fenced: stop your timers in your cleanup). All of it goes in one write with the package's record, and your plugin stops (its cleanup called) only once that has landed: a Remove that fails (a write the store refuses, say on a full phone, or a storage error) leaves it as it was (running, if it was), with all it stored, and Remove can be tapped again. Its writes land again from then on; one it made while the Remove was trying is dropped, not made again. annai's own lines about it stay: the model calls and web requests it made through annai (their replies and addresses, signed by annai with the plugin's tag) and their cost in Spending, its install and update lines (its address, keys blanked), its `plugin.reset` line (Install fresh), its `plugin.remove` line and, if annai had switched it off after errors, its `plugin.disabled` line, and its record in the older versions of annai's list of what is installed (all that the record held, with the keys in its address blanked), so Spending's figures stay true and the history of what was installed stays; none of them is the plugin's own data. What it wrote into a trip stays: that is the trip's. Removing a provider plugin removes the providers made from it, each in one write with its key, its models, their places in roles and the photos uploaded to its abilities, then the plugin; one that fails leaves the providers removed before it removed and the plugin as it was, and Remove again removes the rest (a provider's kept turns and photo uploads are deleted at the provider first, so a removal that fails may already have lost them there). Removing the last provider made from it removes the plugin; if that removal is the one that fails, the provider and its key are gone and the plugin stays, to be removed from Settings → Plugins. Then annai's own protocol plugins that nothing requires and no switched-on ability uses go too (when one can't go, it and the ones after it stay until a later prune, and the removal went through, with a line in Trace); a third party's stays.

## Names and conflicts

Some things plugins register have a name only one plugin can hold: tools, protocols (endpoint types), kinds of backup place, skills, personalities, card types, search providers, and the components (`avatar`, `dock`, `now-card`, `plan-row`). Hooks and the slots that add things up (chips, sections of today's itinerary, dock actions, tabs, settings pages, screens, themes) never clash.

- **One owner per name,** in a fixed order: annai's built-ins, then its official plugins, then third-party plugins by when each was first installed (an update keeps its place), then by id. What plugins register is kept in that order (your tools, hooks, slots and the rest after those of every plugin before yours), whichever start ends first ("The entry module": plugins start side by side). annai's own components, and the skills it ships, are annai's even when nothing draws them.
- **The user's choice comes first.** A plugin whose name is taken isn't used, and its page says "Not used: the tool weather is already provided by Places tools", with **Use this one instead**. The choice is kept, shown on both plugins' pages ("The tool weather: this one is used (your choice)") with **Undo**, and holds while your plugin runs; while it is off, the next in order is used. Removing a plugin forgets the choices that named it.
- **`replaces`** in your manifest names what you mean to replace. The install screen says "It replaces how Shiori looks from annai", with **Install and use it** and **Install, keep annai's** (for a plugin with code, which says what it could do with the keys saved now, **Install anyway and use it** and **Install anyway, keep annai's**, as every way to install it says "anyway"); nothing is chosen until one is tapped. Without `replaces`, your plugin installs, and the user finds the switch on its page.
- **What no choice moves:**
  - the agent loop's own tools (`speak`, `show`, `ask`, `wait`, `sleep`, `skill`, `tell_koe`, `tell_kokoro` and the rest of Shiori's own): a plugin's tool by one of those names is never used;
  - protocols and kinds of backup place: they are handed the keys the user gives (a provider's, a place's), so the one used is annai's own, else the one installed first. A name annai's own plugin provides is never yours, even before annai's is installed: while annai's is off or not there, nothing has it, and a call says its plugin isn't running. When a protocol annai has is needed, annai's own is installed, even if yours has its name. Give yours a name of its own.
- **Your provider's id is your plugin's id,** and only your plugin's description and setup are its.
- **Owners are named plainly:** annai, a built-in or an official plugin by its name, any other plugin by its name with its id, "Tides (tides)", so no manifest's name passes for annai's. A package named annai, or a built-in's name (whatever its case, spaces, width or invisible characters), isn't installed.
- **A bug counts against the plugin that registered the thing,** as annai's registry knows it, never against an id the thing says it has.
- **Removing a plugin** removes its tools' switches, but not one for a name another plugin, the loop or annai still has.

A plugin that registers a name twice uses the first.

## The UI

A code plugin's own UI is fully trusted: it draws with any DOM API it likes. Only the slots, components and CSS variables below are stable across annai's updates (spec §16.4); anything else on annai's pages can change without notice.

Every drawing function gets an element annai made, and a `ui` object:

| | |
|---|---|
| `ui.h(tag, attrs, ...children)` | annai's DOM builder (no `innerHTML`, no `style` attribute) |
| `ui.go(hash)` | goes to a screen, such as `'#/plan'` (the open conversation's Itinerary). `'#/now'`, Now's address until timeline stage 8, goes to today's Itinerary of the trip in play, which opens that trip's conversation as its address does; with none in play, home. To the address on show, it draws that screen again once the user is done with it. While a field they typed in, or a choice they made, since their last tap is on the page, or the caret is in a field they entered since then, it waits; their next tap ends it without drawing, and what it would have shown comes with the next draw. A draw can end without coming, so put back what you changed for your work (a disabled button, a "Connecting…") when that work ends, not when the page is drawn again. A tap is one on a button, a link, a `summary`, an element with `role="button"`, or a submit or button input, and uses up what was typed before it: make your submit one of those, and redraw from a tap, not from a field's own change. Your plugin has no way to say a field is saved, so a field the user typed in holds a draw nobody asked for (a plugin that finished starting, a page one adds) until the screen is left, or a tap of theirs draws the screen |
| `ui.trip()` | the open trip's id, or null |
| `ui.toast(text)`, `ui.card({ title, body, tone, actions })` | a toast or a system card (never in Shiori's voice) |
| `ui.shiori.state()`, `ui.shiori.on(kind, fn)`, `ui.shiori.tap()`, `ui.shiori.stop()`, `ui.shiori.send(text)` | Shiori: her state (`{ name, label, work? }`, as the dock shows her: `name` is her look, `label` the words under her (what a tap will do: "Tap to talk", "Tap to interrupt", "Listening", …), and `work` the sign's words beside the Stop while her turn works ("Thinking…", "Sending…", "Waiting 44 s", "Working on …"), absent otherwise; with Koe and Kokoro, Koe's, with Kokoro's work in `work` while Kokoro works behind it, whatever Koe is doing (Koe's own work first), her thinking look with "Tap to talk" over a Koe that rests or waits for the user's turn, or Kokoro's own card's words over a sleeping Koe; then `over` names Koe's own state beneath it; `wait` is `'ask'` while a card waits for the user's choice and `'wait'` while she waits for them to type or speak; `detail` is what she is away doing; `sending` is `true` while her turn's request, or a reader's or a transcription's for it, sends a photo's, a PDF's or a recording's bytes (or a photo's upload goes up), until its send ends (the provider has it, or the send fails or is stopped; an upload's send ends when the uploads end), and absent otherwise, and `work` says Sending…; `rate` is `{ ms }` while her turn's call waits out a provider's per-minute limit at the end of her list (the wait it stated, in ms), and absent otherwise, and `work` says the seconds of the wait, not the provider, also while Kokoro's call waits behind Koe. `name` is her look (`'opening'`, `'listening'` or `'hearing'` while a tap opens or listens during her work), and `detail`, `sending` and `rate` say her work whatever the look. Before 2026-12 `label` said "tap to stop" while she worked and carried the Sending… and the seconds itself, with `name` `'thinking'`), her events (`'state'`, `'event'`), a tap on her, the Stop, a message to her. `send(text)` is a line typed in the dock's box, without the box's move to the conversation (`ui.go('#/talk')` shows the conversation once one is open; while no draft is ready yet, that address goes to Trips): with nothing open, the new conversation opens first and the line goes into it (annai's card says so when none can be made, and nothing is sent); it returns nothing. A tap is the one the dock's Shiori button makes (with nothing open, the new conversation opens first), and always means "I want to talk": it wakes her, cuts her voice and listens, or listens while her turn goes on (what is said joins her turn); `tap()` returns what it did: `'cut'`, `'listening'`, or `'typing'` (no voice here: a dock of your own opens its box); while the new conversation is still being made, a promise of that, of `undefined` when none could be (annai's card says so), so `await` takes both. Before 2026-12 a tap while she worked stopped her and returned `'stopped'`; a plugin may keep a branch for it. `stop()` is the dock's Stop: it stops all of her (her voice and annai's, her turn, her question or wait, Kokoro's turn, a microphone, a live session and the tool call she has running there) and opens nothing, so a reminder's silent card stands and music plays on, and her question's card stays too, with its buttons off; with nothing running it only stops what sounds or listens, and she is asleep (offline when annai is not online); it returns nothing |
| `ui.live.on()`, `ui.live.activity()`, `ui.live.onChange(fn)` | live mode: on or off, `still` / `walking` / `moving-fast`, changes |

A drawing may return a cleanup function, which annai calls when it draws that place again. A drawing that throws (or rejects) counts against your plugin only when it crashes, as a tool's does, and so does a dock action's `run` or a component's code; either way the error is in the Trace, the drawing's element stays empty, and the rest of the screen draws. A component's `create()` that returns no `el` (an element) counts against your plugin too, and annai's own is used; annai checks an avatar for `setState` and `setLevel` as well, and nothing more of it (`glance` and `blink` are called when they are there). An avatar whose calls throw: each crash counts as above, and so does what a promise one returns rejects with; any call that works (a promise once it resolves) ends your plugin's run of failures. Your avatar keeps its place while your plugin is on: annai's own takes it once your plugin is switched off, as the dock is made again. A call that keeps throwing while another works (a `setState` that throws between `setLevel`s that work) is not switched off: catch what your own calls can't do. An `Error` in your own words, or one for want of a link (the device offline, say), is in the Trace and shown nowhere else: say it in what you draw, or with `ui.toast`.

annai takes no sideways swipes of its own (since timeline stage 8, which took the top bar away): a sideways gesture of yours (a slider you draw, a map) keeps its swipes as it is. The class `no-swipe`, which kept one from the top bar's swipes, is no longer needed and does nothing where it is still set.

To change what a chip or a section shows, keep the element it was given and change it in place from your own code (a timer, `ui.live.onChange`, a hook), until its cleanup runs. Don't register it again for that: each registration, and each removal, makes annai draw the screen and the dock again.

- **Slots,** `annai.ui.slot(slot, item)`; every item has an `id` (lowercase letters, digits and dashes):
  - `'status-chip'`, `{ id, render(el, ui) }`: a chip in the dock's row of chips, after the voice and live chips. The dock is on a trip's screens (its replay too), Driving and a plugin's own screens (`#/ext/…`); elsewhere it shows only while she isn't asleep or offline or annai's voice says something, for the 2.5 seconds her last words linger, or while its box is open, and a chip shows with it (while Kokoro works behind a Koe that sleeps or is offline, only her sign shows there, with no chip) (the user, 2026-11-29: "shiori bottom bar shall only be visible in a trip?").
  - `'now-section'`, `{ id, title, render(el, ui) }`: a section at the top of the Itinerary's today, after its chips (the Now screen's too until timeline stage 8; the same arguments).
  - `'dock-action'`, `{ id, label, icon, run(ui) }`: a button in the dock after Type (shown wherever a status chip is, as above); `icon` is 1 or 2 characters, `label` its name.
  - `'trip-tab'`, `{ id, title, render(el, ui, { trip }) }`: a button on a trip's page, after Replay, opening a page of yours for that trip.
  - `'settings-page'`, `{ id, title, render(el, ui) }`: a page listed under Settings → From plugins and on your plugin's page.
- **Card types,** `annai.ui.cardType({ type, name, description, schema?, render(data, el, ui) })`: a kind of card Shiori can show. Her `show` tool gains `type` and `data`, and its description lists your type with its description; `data` must pass `schema` when you give one, or Shiori is told why. The card's label reads "SHIORI · <NAME>". A card of your type shown while your plugin is off shows its title and text.
- **Components,** `annai.ui.component(name, impl)`. A component is a name with one owner, annai's own until the user chooses yours: declare it in `replaces`, and your install screen asks ("It replaces how Shiori looks from annai"); without it, your plugin's page says Not used, with a switch. annai's own is used when your `create()` fails (a crash in it counts, as anywhere; a return with no `el`, or an avatar's without `setState` or `setLevel`, counts too):
  - `'avatar'`, `{ create({ size }) }` returning `{ el, setState(state), setLevel(0..1, who), glance(dx, dy), blink() }` (spec §16.3).
  - `'now-card'`, `{ render(el, ui, { title, place, chips, liveOn }) }`: the top of the Itinerary's today: where you are and its chips (the Now screen's too until timeline stage 8; the same arguments).
  - `'dock'`, `{ create(ui) }` returning `{ el }`: the whole dock. Give `el` the class `dock`: it brings annai's dock look (fixed at the bottom, on paper, with its padding) and is what annai's rule that takes the dock off the screens it is not on (see the status chip above) is written for; a replacement dock without it has neither, and is not hidden.
  - `'plan-row'`, `{ render(li, row, ui) }` with `row = { trip, path, when, title, fixed, place, kind }`: one row of the Itinerary's timetable (Now's too until timeline stage 8). A row is a plan item, or a booking no plan item stands for on that day: then `kind` is `'booking'` (a ride's own, `'ferry'`, `'bus'` or `'coach'`, for a ride stored as `other` before booking-next, with a ride item linked to it and no end of its own: since 2026-11-18, so Driving drops its port once it leaves), `path` the booking's (`/bookings/…`), and `title` the words annai shows ("Check in · Hotel Aurora Test"); a stay's check-in and check-out are two rows with the same `path`, and so are a booked flight's, train's or ride's departure and its arrival ("Arrive · …", with no `place`), whatever the day (since 2026-11-17; a same-day one was one row before); a plan item of one that ends the same day is still one row, with its end. `fixed` is true for a plan item stored as fixed, and for the check-out, return or arrival of a booking when a fixed plan item linked to that booking ends there; for a booking nobody marked it is false (annai draws no mark on that row; since 2026-11-16). The quiet night lines of a stay are annai's own, never passed to a plan-row.
- **Screens,** `annai.ui.screen({ id, title, render(el, ui), tab?, homeFor? })`: a page at `#/ext/<your id>/<screen id>`. `tab: true` adds a link to it in a quiet row under the head of Trips, annai's home (a top-bar tab until timeline stage 8); `homeFor: 'walking'` (or `'still'`, `'moving-fast'`) makes annai hand over to it once when live mode says that activity starts, as it hands over to Driving: from Trips, the Conversation and the Itinerary, and not while someone is typing. Its page's crumb goes to Trips.
- **Themes,** `annai.ui.theme('theme.css')`: a CSS file in your package, loaded while your plugin runs. Set annai's CSS variables (in `src/ui/tokens.css`): colors (`--paper`, `--sheet`, `--ink`, `--ink-2`, `--line`, `--ai`, `--ai-ink`, `--ai-wash`, `--amber`, `--amber-wash`, `--risk`, `--risk-wash`, `--ok`, `--ok-wash`, `--lattice`, `--shadow`; and `--trip-full` and `--trip-edge`, each an OKLCH "lightness chroma" pair such as `0.925 0.065`, the colour and the edge of a trip's card at full strength, which takes its own hue: a theme that turns annai light or dark against the phone's scheme sets these too, or a trip's card keeps the phone's colour under the theme's words), type (`--f-display`, `--f-body`, `--f-mono`) and spacing (`--radius`, `--gap`); set them inside `@media (prefers-color-scheme: dark)` too for the dark theme.

## Following the log

`annai.hooks.on(fn, { types })` calls `fn` with each log entry appended after a write commits (`types` filters by entry type, such as `['file.write']`). Entries are frozen copies: hooks read the log, they can't change it (spec §5.4). Hooks follow what you, Shiori and annai do, never what plugins do: no entry a plugin caused reaches any plugin's hooks, yours or another's. That covers the entries a plugin appended and the ones annai logs for its `annai.net.fetch` requests, its `annai.llm` and `annai.llm.decide` calls and its `annai.wake`, so two plugins can't feed each other. What a plugin causes any other way (a file it writes, Shiori's turn after its wake) does come back, so don't answer every entry with another. Your hooks get at most 1,000 entries in 10 seconds: one more switches your plugin off at once, as a loop, with a card saying why (spec §5.5). An error in a hook is in the Trace, and counts against your plugin only when it is a crash, as everywhere else ("The entry module"): one for want of a link (the device offline, `annai.llm` with no model to reach) or in your own words counts nothing, and is shown nowhere else.

## Settings

A manifest's `settings` is a JSON Schema object. annai draws a form from its top-level properties on your plugin's page:

- `string` as a text field, a password field when it has `writeOnly: true`, a choice when it has `enum` (its values shown as they are) or `oneOf` of `{ "const", "title" }` (each one's `title` shown, and translatable: `oneOf: [{ "const": "basic", "title": "Basic" }]`);
- `number` and `integer` (with `minimum` and `maximum`), `boolean` as a switch;
- `title` labels a field, `description` explains it, `default` fills it when nothing is saved.

What the user saves is checked against the schema and comes back from `annai.settings.get()`, over the schema's defaults. A `writeOnly` string goes to your secrets instead, never into a file: read it with `annai.secrets.get(key)`. A `writeOnly` field of any other type is one annai can't show, and it never goes into a file either. Other kinds of property are listed as ones annai can't show; draw a settings page of your own for them.

**Reset settings** on your plugin's page clears its settings file, with that file's history, and all its secrets; it keeps the package, the address it was installed from (annai's own secret, not one of yours), its on/off state, its tools' switches and what it wrote into trips. Your plugin keeps running, so read settings and secrets when you need them, and treat a missing setting as its default and a null secret as one not set.

## Tools Shiori uses

A tool is something Shiori can call: a name, a description she reads, an input JSON Schema, and `run(input, call)`.

```js
export function activate(annai) {
  const { tsv } = annai.helpers;
  return annai.tools.register({
    name: 'tides',
    description: 'Low and high tides near a point today, as TSV: time, kind, height_m.',
    input: { type: 'object', properties: { lat: { type: 'number' }, lng: { type: 'number' } }, required: ['lat', 'lng'] },
    async run({ lat, lng }, call) {
      const res = await call.fetch(`https://tides.example/api?lat=${lat}&lng=${lng}`, { signal: call.signal });
      if (!res.ok) throw new Error(`The tide service answered ${res.status}. Try again later.`);
      const { tides } = await res.json();
      return tsv(['time', 'kind', 'height_m'], tides.map((t) => [t.time, t.kind, t.height]));
    },
  });
}
```

- **What `call` holds:** `trip` (the open trip's scope, or null), `signal` (stop when it aborts: the user pressed Stop or opened another conversation, or the call ran past its time limit, 150 seconds, after which Shiori is told it didn't finish; give each request of your own a shorter limit, so a server that never answers leaves time for another way), `model` (the model that called the tool, with what it takes, such as `input: ['text', 'image']`), and `fetch` (traced).
- **What to return:** text, or `{ content, images?, document?, isError? }` (`content` is the text; `isError: true` makes it an error Shiori sees). An object with a `content` text and at least one of those others, or with `content` alone, is that result (one with a `content` text and `heard` or `endTurn`, which annai's own tools use, keeps its text and any pictures, document or `isError`, without those two); any other object, a list or a number is sent as JSON, and nothing (`undefined` or `null`) is `done`. Lists are best as TSV with `annai.helpers.tsv` (spec §4.7). Shiori reads the text, and the trace keeps it, with every key annai keeps blanked as `«key»` (a service may repeat its address, key and all, in a paging link); photos and a document pass as they are. While annai can't read the keys it keeps, the text is a note saying it couldn't check it.
- **Photos in a result:** `images: [{ mediaType, data }]` (base64) or `[{ mediaType, hash }]` (content annai already stores). annai keeps them named by the result, so they survive a reload and go when the trip is removed (spec §4.9). A hash alone must be the open conversation's own content: a file of its trip or of `/me/`, or something its log already names. Another trip's content, named by its hash, isn't there: the result is the tool's error (spec §4.1).
- **Errors are answers.** Throw an `Error` with plain words and what to do; Shiori sees it, every key annai keeps blanked as `«key»` (while annai can't read them, a note saying it couldn't check the words), and adapts. For a tool's error, only a crash counts against your plugin: a `TypeError`, `ReferenceError`, `RangeError`, `SyntaxError`, `EvalError` or `URIError`, a `DOMException` named `SyntaxError`, `InvalidCharacterError`, `DataCloneError`, `HierarchyRequestError` or `IndexSizeError` (the engine's names for a bad selector, `atob` on bad input, `structuredClone` of a function and the like), or a value thrown that isn't an `Error`. Every other `DOMException` (`AbortError`, `TimeoutError`, `NetworkError`, `QuotaExceededError`, `InvalidStateError`, `NotFoundError`) is an answer. A browser's fetch failure and an invalid address aren't crashes. A fetch failure is a `TypeError` whose whole message is one of the engines' own sentences for a request they couldn't make or finish, as measured in Chromium, WebKit and Firefox: "Failed to fetch" and "network error" (Chromium), "Load failed" (WebKit, every browser on an iPhone), "FetchEvent.respondWith received an error: …" (WebKit, a request annai's own offline service couldn't answer), "NetworkError when attempting to fetch resource.", "Content-Length header of network response exceeds response Body." and "Error in input stream" (Firefox); a `TypeError` that only names a fetch or the network (`this.fetch is not a function`) is a crash. An invalid address is a `TypeError` whose whole message is the engine's sentence for one, as `new URL`, `new Request` or `fetch` throws it, the address inside it as given: "Failed to construct 'URL': Invalid URL" (or "Invalid base URL"), "Failed to construct 'Request': Failed to parse URL from …" and, from `fetch`, "Failed to execute 'fetch' on 'Window': Failed to parse URL from …" (Chromium); "… cannot be parsed as a URL." (or "… cannot be parsed as a URL against ….") and, from `new Request` and `fetch`, "URL is not valid or contains user credentials." (WebKit); "URL constructor: … is not a valid URL.", "Request constructor: … is not a valid URL." and, from `fetch`, "Window.fetch: … is not a valid URL." (Firefox); for an address with a name or password in it, "Failed to construct 'Request': Request cannot be constructed from a URL that includes credentials: …" (Chromium; from `fetch`, "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: …") and "Request constructor: … is an url with embedded credentials." (Firefox; from `fetch`, "Window.fetch: … is an url with embedded credentials."). A message that only quotes such words is a crash. A browser `Event` with no words that your tool rejects with (`img.onerror = reject`) isn't a crash either: Shiori reads what it was fired at and its type ("Error: HTMLImageElement error event"). Your tool's `call.fetch` and `annai.net.fetch` are the sure way for the request: annai names its failures itself; a body your code then reads that breaks off rejects in the engine's words (read as for the browser's own `fetch` below), so read it inside a `try` and throw your own words. For the browser's own `fetch` annai goes by the engine's words for a failed request, and a sentence it doesn't know (a browser or an iOS version it wasn't measured on may word one otherwise) counts as a crash (for that run of annai: nothing of it is kept). A bad address you open a socket or an `EventSource` on yourself is the engine's `SyntaxError`, which counts: check it with `new URL` and its scheme first, and throw your own words. Three crashes of your plugin in a row, with nothing of your plugin working in between, switch it off; a crash is what counts wherever annai runs your code once it has started (a tool here, a hook, a drawing above; a start counts nothing; a component's `create()` that returns no `el`, or an avatar's without `setState` or `setLevel`, counts too), and an endpoint type's are under "Protocols (endpoint types)", "Errors".
- **Keep results short.** A result over 40 000 characters is cut. Return a page of results, and take a `from` or `page` input for more.
- **Every tool can be switched off** in Settings → Tools, and every call, its input and its result are in the trace.
- **When Shiori is two halves** (Koe and Kokoro, spec §6.8), a plugin's tools are Kokoro's: the half that thinks and works. Koe, the half that talks, has annai's own quick set (reads, the offline pack's places, light changes), and asks Kokoro for the rest. annai's places tools are called with `call.offline` for Koe: read only what is on the device, and say so when it isn't there. A tool switched off is off for both halves.

## Model providers

A model provider is usually data: one `annai-plugin.json` with a `provider` description and no `entry`, requiring the protocol plugins its abilities speak through. annai's own are in `plugins-official/provider-*`. OpenAI's, trimmed:

```json
{
  "id": "provider-openai", "name": "OpenAI", "version": "1.0.0", "api": 1, "category": "providers",
  "requires": [{ "id": "openai-responses", "version": "^0" }, { "id": "speech-openai", "version": "^0" }],
  "provider": {
    "baseUrl": "https://api.openai.com/v1", "key": "required", "keyUrl": "https://platform.openai.com/api-keys",
    "abilities": {
      "chat": { "kind": "chat", "type": "openai-responses", "name": "Chat (Responses)",
        "models": [{ "providerId": "gpt-6-luna", "name": "GPT-6 Luna", "prices": { "input": 0.1, "output": 0.5 } }] },
      "chat-completions": { "kind": "chat", "type": "chat-completions", "on": false, "tunables": { "systemRole": "developer" } },
      "voice": { "kind": "voice", "type": "openai-speech", "models": [{ "providerId": "tts-1", "name": "TTS-1 (Nova)", "tunables": { "voice": "nova" }, "prices": { "perMillionChars": 15 } }] }
    },
    "roles": { "recommended": { "main": ["gpt-6-luna"] } }
  }
}
```

- **The provider:** `baseUrl` (empty when the user gives one); `key`: `required`, `optional` or `none` (no key field); `keyHeader` when the key goes in a header of its own rather than the protocol's way (annai puts it there and gives the protocol no key); `keyUrl` and `note` for its page; `headers` sent with every ability's requests; `local: true` for a server the user runs; `freeTier` when its keys may be on a free tier the user can't tell from the key (Gemini's): its page then offers "This key is on the free tier (… doesn't charge)", naming who by the string you give (Gemini's is `"Google"`), or your plugin's name for `true`; with it on, every call of that provider is free in the Trace and counts nothing toward Spend per day. Every address must be https, or http only for `localhost` or `127.0.0.1`.
- **Where a key goes is checked where it is sent.** annai fetches what a protocol builds only at the origin of its ability's address; any other request is refused, unsent ("…built a request to <origin>, not its address <origin>. Check its tunables."). A tunable a protocol joins onto the address (`path`, `listPath`), on an ability, a model or `modelDefaults`, must be a path from it: starting with `/`, with no `//` or `@`.
- **Each ability** (an id of lowercase letters, digits and dashes) has a `kind` (`chat`, `transcription`, `voice`, `realtime`), a protocol's `type`, and optionally a `name`, `on: false` to start switched off, its own `baseUrl`, `tunables`, `extraBody`, a `note`, a `noWindowNote` (shown only while one of its models has no context window, such as one added before your list gave windows: what to do about it), `modelDefaults` (what a model added by id or from a list starts with, such as `providerTools` or `cacheTtls`) and `models` (each with a `providerId`, and the model settings of spec §9.2). A model's `name` names the model alone: the screens put your provider's name before it ("OpenAI / GPT Transcribe"), so don't begin it with that name; a name another model already has becomes the first free "name (2)", when a provider is added and when an update renames a model. A model an update adds whose `providerId` the ability already has (the user added it by id or from a list) is not added: the user's stays as it is.
- **Prices that change on a date:** a model's `prices` may carry `schedule`, a list of `{ "from": "2027-01-01", ...the fields that change }` (`from` is a YYYY-MM-DD, taken as UTC midnight). A call is priced by what was in force when it was made, so a price change Google or OpenAI has announced needs no release on the day. Entries lay over the base in date order, but never over a price the user typed. Prices name only what annai knows (`input`, `output`, `cacheRead`, `cacheWrite`, `cacheWrite1h`, `audioIn`, `audioOut`, `image`, `cacheReadAudio`, `cacheReadImage`, `perMinute`, `perMillionChars`, `minSeconds`, `tiers`, `schedule`), and a description that names another, or has a date twice, is refused. A price per character or per minute that you work out from a per-token one is your own conversion: say so in the ability's `note`, as provider-gemini does.
- **Provider tools** (a model's `providerTools`, or `modelDefaults`' for every model added later): tools the provider runs itself (spec §9.5), each `{ id, name, kind, patch, pricePerCall?, usageKey?, paidOnly?, freePerMonth?, label?, note?, shows? }`. `kind` is `search`, `fetch` or `other`; `patch` is merged into a request whose role asks for that kind (Settings → Tools, "Search via"); `pricePerCall` (USD) × the count the protocol reports under `usageKey` is its cost. `paidOnly`: never sent on a key marked free tier, where the model has no such tool. `freePerMonth`: that many calls a month cost nothing, by this device's count. `label` and `note` give it a switch on the provider's page, under its ability, the same switch as Settings → Tools. `shows`: marks a tool whose reply is shown to the user as written, a string (your protocol yields the attribution, below). The card is titled by the attribution's `source`, in the screens' language for Google Search, not by `shows`; Shiori is told her reply is shown so while it is on, and older annai quote her these words too. Google Gemini's Google Search, on each Gemini 3 model:

  ```json
  { "id": "gemini-google-search", "name": "Google Search", "kind": "search", "patch": { "tools+": [{ "type": "google_search" }] },
    "pricePerCall": 0.014, "usageKey": "google_search", "paidOnly": true, "freePerMonth": 5000, "label": "Let Gemini search Google",
    "note": "Google gives 5,000 searches a month free on paid projects, then $14 per 1,000: …", "shows": "From Google Search" }
  ```
- **`roles`** suggests models: `recommended` and `free`, each role to provider model ids among the abilities of its kind (chat roles `main`, `utility`, `decide`; Koe's `koe-realtime`, realtime, and `koe-classic`, chat; `speech-in` transcription; `speech-out` voices). Adding a provider fills chat roles still empty, never Koe's (only "Use the recommended models" does, and a realtime model it puts in `koe-realtime` makes Realtime Koe's mode); its speech models go behind the free entries. Koe's lists were one, `koe` (chat or realtime), from 2026-10-19 to 2026-10-22: a description that still names it checks, and its models go into the two lists by kind. Before that they were `koe-talk` and `koe-type`. A role annai doesn't know (those two, or one a later version adds or renames) is skipped, never a reason to refuse the description.
- **`requires`** must cover every protocol of an ability that starts on. One that starts off brings its protocol when the user turns it on.
- **One key per provider.** The user may add several providers from one plugin (two accounts); each has its own key, models and places in roles. annai keeps the key in its secrets, and hands it only to the protocol a call goes through, never to another provider's plugin. A data-only provider can't read it at all; a plugin with code runs with annai's full access (the install screen says so), so the user trusts it with every key.
- **Updates:** when your plugin's version changes, the providers made from it take the new description; the user's own changes stay, new models join no role, and a new ability arrives switched off.

**Quirks are data.** A server's differences are written in its description, not in code. The servers people run show how (`plugins-official/provider-llamacpp`, `-vllm`, `-sglang`, `-ollama`, `-lmstudio`): each has its default address, `local: true`, notes on how to let annai's address in, and how its thinking is switched, as the reasoning map every model added from its list starts with. llama.cpp's, trimmed:

```json
"chat": { "kind": "chat", "type": "chat-completions",
  "modelDefaults": { "reasoning": {
    "off": { "reasoning_effort": "none", "chat_template_kwargs": { "enable_thinking": false } },
    "medium": { "reasoning_effort": "medium", "chat_template_kwargs": { "enable_thinking": true } } } } }
```

Each level is a patch merged into the request body (spec §9.3), and level off is what a quick decision asks for. vLLM's and SGLang's maps send `reasoning_effort` and `chat_template_kwargs` (`enable_thinking` and `thinking`, as their models' templates read one or another; the explicit kwargs win where a server derives them from the effort); Ollama's names only off (`"reasoning_effort": "none"`) and leaves low, medium and high empty, so they send nothing: it refuses any named level for a model that can't think. (Its plugin's list gives a model that can think the named levels: see below.) An empty level is still a level, and the nearest one to a level the map lacks. A tunable can be a quirk too: llama.cpp's chat turns on Chat Completions' `enforceToolCall`, so a tool annai forces (the quick decision's) goes as `tool_choice: "required"` when it is the only tool offered, as llama-server accepts a named tool but doesn't force it. Where reasoning comes back, and usage in the stream, are the protocol's (Chat Completions reads `reasoning_content` and `reasoning`), so they need nothing. `keywords` let a search find a plugin by another name: llama.cpp's include Unsloth and KoboldCpp, which run it.

## Model providers with code

Most providers are data. A provider with quirks no data can carry (a sign-in, a model list in a shape of its own, an error that means something else) has an `entry` too, and its `activate` calls `annai.providers.setup` once. It must describe a provider (`provider` in its manifest). Every part is optional:

```js
export function activate(annai) {
  return annai.providers.setup({
    panel(ui, provider) { … },          // → an element, or null
    keyField: true,                     // false: no standard key field after the panel
    async returned(params, ui) { … },   // annai's address came back after ui.expectReturn()
    classify(status, body, ability) { … },  // → an error kind, or null
    headers(ability) { … },             // → { name: value }, synchronously
    async list({ ability, endpoint, key, fetch, protocolList }) { … },  // → listed models
  });
}
```

- **`panel(ui, provider)`** draws your part of the setup. With `provider` `{ id, name, key }` (key: whether one is saved), it is drawn on that provider's page, in the key's place; the standard key field follows unless `keyField` is false. With `provider` null, it is your own Add flow: Add on your provider installs your plugin and opens it on a screen of its own, with Add by hand beside it (the provider as your description has it, set up on its page), and a provider your panel adds with `ui.add` opens its page. Leaving that screen with no provider made from your plugin removes it again, if Add installed it for this. annai also draws it as the one-tap start when your plugin is the featured one. Return null where you have nothing to add (Custom provider does on a provider's page, which keeps annai's switches). Build it with `ui.h`, with handlers as `on…` attributes. A crash in it (as for a tool), or a panel that isn't an element, counts against your plugin; either way the screen draws without it.
- **`ui`** (the setup's own) has `h`, `render()` (draws the screen again, waiting while the user is working on it, as `ui.go` to the address on show does: it too can end without coming, so a button you disabled for your work goes back when the work ends) and `returnsElsewhere` (true on an iPhone Home Screen app, where a page you open comes back to Safari, not to annai: show a code to paste there). Cards and toasts are `annai.ui.card` and `annai.ui.toast`. And:
  - `ui.add({ key, roles, name, baseUrl, abilities })` adds a provider from your description, installing the protocols of the abilities turned on; `roles` is `"free"` (the default), `"recommended"` or null. An address (`baseUrl`, or an ability's) must be one annai takes, at an origin your description names, as your install screen said keys go there; a `catchAll` provider may give any. It gives the provider's id.
  - `ui.keep(providerId, key)` sets the key of one of your own providers (null removes it). Another plugin's provider is refused.
  - Both keep the key in annai's secrets, for that provider alone: your plugin needn't store it, and the provider contract never hands it another provider's. A key given as a function is called only once everything else is in place (the plugin, what it requires, the provider found), so a key made for annai, such as a sign-in's, is never lost to a failed install.
  - `ui.expectReturn()` says you are sending the browser away, to come back to annai's address (`location.origin + '/'`). The next load of that address with a query, within 15 minutes, calls your `returned(params, ui)` once plugins have started, with the query's parameters; the query leaves the address, Settings → Models says the sign-in is being finished, and what you throw is shown on a card titled by your plugin's name. A query no plugin expected (or one past the 15 minutes) is removed, and a card says a sign-in came back too late, to start it again.
- **The page must not wait before opening another.** An iPhone opens a page only from the tap itself: make a link's address before the tap (a pending sign-in can wait in your own localStorage key), never after an `await`.
- **`classify(status, body, ability)`** is asked before the protocol's own, for an error response from one of your abilities: give a sharper kind (`rate`, `credit`, …) or null. Anything but one of annai's error kinds counts as null. A crash in it counts against your plugin as anywhere, and any other throw is that call's error: it counts against the plugin that owns the endpoint type (a protocol's, which may be another plugin), as any failed call of one does ("Errors" under "Protocols (endpoint types)").
- **`headers(ability)`** is synchronous (an `async` one isn't supported: its promise adds no header) and gives an object of headers that join each request of that ability, after the description's and the user's (a return that is no object adds none; an array's string items become headers named "0", "1", …; a value that isn't a string is left out). A header that carries the key (`authorization`, `x-api-key`, or the provider's `keyHeader`, in any case) is left out: the key is the user's, in annai's keeping. A `headers` that throws an error in its own words (no crash) fails only the model it was asked for, before anything is sent, and counts nothing: a chat call asks the next model in the role's list (a card names the model with your words when no model answers), and Test, Try this model and Fetch model list show your words. Its one `plugin.error` line (no count) can also come from annai's own background checks (photo uploads, kept turns), even for an ability nothing is using.
- **`list(...)`** lists an ability's models in the protocol's place, called only at an ability's address that parses, unless its protocol is a `run` type (see "Errors" under "Protocols (endpoint types)"). `protocolList()` gives the protocol's own list, to build on. `fetch` sends only to the ability's address (another origin is refused, unsent) and never follows a redirect, as annai's own requests with a key don't. A crash in it counts against your plugin, and the protocol's list answers. A return that is no array counts nothing: the protocol's list answers, one `plugin.error` line says what it gave, and it neither adds to nor ends a run. Items with no `providerId` are left out.
- **`featured`** in your manifest counts only in annai's own catalog.

OpenRouter's (`plugins-official/provider-openrouter`) is a sign-in panel, `returned` and `classify` (its free-model limit is too many requests, not an account out of credit).

Custom provider's (`plugins-official/provider-another-address`) is an Add flow: a panel that looks for what an address offers, at no cost, then adds the provider with what it found. `probe.js` asks for the model list and sends an empty request (no model, no input; a chat path's carries an output limit of one token, in case a lax server runs it anyway) to each path annai knows, at most four at a time, reading each answer against a control request to a path that can't exist, so auth in front of every path, or JSON for anything, finds nothing. Its panel, trimmed:

```js
import { probe, LOOKS } from './probe.js';
export function activate(annai) {
  const io = {
    fetch: (url, init) => annai.net.fetch(url, init),   // traced; the probe sends each with redirect: 'manual'
    reach: (url) => annai.net.fetch(url, { mode: 'no-cors', credentials: 'omit' }).then(() => true, () => false),  // there at all?
    problem: annai.helpers.addressProblem,             // an address annai sends keys to
  };
  return annai.providers.setup({
    panel(ui, provider) {
      if (provider) return null;                        // a provider's own page: annai's switches
      const address = ui.h('input', { id: 'probe-address', type: 'url' });
      const key = ui.h('input', { id: 'probe-key', type: 'password' });
      const look = ui.h('button', { type: 'button', onclick: async () => {
        const r = await probe(address.value, key.value || null, io);
        const found = LOOKS.filter((l) => r.abilities[l.id].state === 'found');
        await ui.add({ name: new URL(r.base).host, baseUrl: r.base, key: key.value || undefined, roles: null,
          abilities: Object.fromEntries(found.map((l) => [l.id, { on: true, ...(l.root ? { baseUrl: r.root } : {}) }])) });
      } }, 'Look for what it offers');
      return ui.h('div', {}, address, key, look);
    },
  });
}
```

The real one shows what was found (✓, ✗, or ? with the reason) and adds only on Add with these, a speech path switched on only where the model list names a model for it: some servers answer a speech path whatever their models can do. A request a browser couldn't make is told apart by `reach`, a no-cors GET: it reaches a server whatever its CORS says, so a server that answers it doesn't allow web apps, and one that doesn't isn't there. A browser sends a no-cors request only if it may follow a redirect, which is why it carries no key, body or cookies. llama.cpp's, Ollama's and LM Studio's are a `list` each, which reads the context a server serves from its own API. llama.cpp's, whole:

```js
const root = (base) => String(base).replace(/\/+$/, '').replace(/\/v1$/, '');
export async function list({ endpoint, key, fetch, protocolList }) {
  const listed = await protocolList();
  const props = await fetch(`${root(endpoint.baseUrl)}/props`, { headers: { ...endpoint.headers, ...(key ? { authorization: `Bearer ${key}` } : {}) } })
    .then((res) => (res.ok ? res.json() : null)).catch(() => null);
  const n = props?.default_generation_settings?.n_ctx;
  const kinds = props?.modalities;
  const alias = props?.model_alias;
  const tags = listed.filter((m) => typeof alias === 'string' && m.providerId.startsWith(`${alias}:`));
  const named = listed.filter((m) => m.providerId === alias || (tags.length === 1 && m === tags[0]));
  const loaded = !props ? [] : named.length ? named : listed.length === 1 ? listed : [];
  return listed.map((m) => (!loaded.includes(m) ? m : {
    ...m,
    loaded: true,
    ...(Number.isInteger(n) && n > 0 ? { contextWindow: n } : {}),
    ...(kinds && typeof kinds === 'object' ? { input: ['text', ...(kinds.vision ? ['image'] : []), ...(kinds.audio ? ['audio'] : [])] } : {}),
  }));
}
export function activate(annai) {
  return annai.providers.setup({ list });
}
```

## Protocols (endpoint types)

An endpoint type teaches annai one model protocol. The core contains none (spec §9.1).
annai's own Chat Completions, Anthropic Messages, OpenAI Responses and Gemini API types are plugins too: see `plugins-official/`. A protocol's `endpoint` is a provider's ability: `{ id: "<provider>/<ability>", provider, ability, type, name, baseUrl, headers, tunables, extraBody }`, its `name` the provider's, with `free: true` when the user marked its key as on a free tier. `extraBody` is the ability's Extra request fields (the model's are `model.extraBody`): a request patch (spec §9.4) that may hold nulls, which remove the field when it is merged with `helpers.mergePatch`. annai merges both into a chat type's body itself, and a voice type merges them into its own (below). The pages offer them only for chat and voice: a type of the kinds `transcription` and `realtime` is given no Extra request fields by the pages; values saved before stay in the record and still reach such a type's endpoint, as a provider's description's do, and no official type of those kinds reads them. Providers require a protocol as `^N` of its version's major, so its major is its interface: change it only when a provider would have to change.

```js
export function activate(annai) {
  const { sse, ProviderError } = annai.helpers;
  return annai.providers.register({
    type: 'my-protocol',                 // lowercase letters, digits and dashes
    name: 'My protocol',
    tunables: { path: '/v1/chat' },      // defaults the user can change per ability and model
    build({ endpoint, model, key, tunables, request }) {
      return { url: endpoint.baseUrl + tunables.path, headers: { authorization: `Bearer ${key}` }, body: { model: model.providerId } };
    },
    async *read(res) {
      for await (const { data } of sse(res.body)) {
        // yield { type: 'text', text }, { type: 'tool_call', id, name, input }, { type: 'usage', usage }, …
      }
      yield { type: 'stop', reason: 'end' };
    },
  });
}
```

- **What annai does around it:**
  - It merges the ability's and the model's extra fields, and the reasoning level's patch, into the body `build()` returns.
  - It sends the request and reads it until the first output arrives in time. To a few addresses known to read one (Gemini's, Anthropic's, OpenRouter's chat), the JSON goes up gzipped, a speech type's too when its `body` is a string: that is annai's doing, so return the plain `body`, and no `content-encoding` header.
  - It assembles the reply, and works out its cost.
  - It falls back to the next model of the role when this one fails.
  - It records every attempt in the trace, without keys.
- **Show progress:** yield `{ type: 'reasoning_delta', text }` for each piece of thinking as it arrives, and the whole block as `{ type: 'reasoning', text, signature? }` when it ends. annai gives up on a model that sends nothing for a while (spec §9.6), so a model that thinks silently looks like one that never started. Any `reasoning_delta`, an empty one too, restarts that wait. So does `{ type: 'tool_input', id, name, partial }`, a tool call's arguments so far, as text: yield one for each piece, under the id its `tool_call` will have, for a long value to show it is being written and for `speak` to be said from its first sentence. Ask your provider for the pieces as they are written where it holds them back (Anthropic's API does: at its own address, `api.anthropic.com`, Anthropic Messages sends `eager_input_streaming` on each of annai's tools). Yield the `tool_call` only once its arguments are whole; for arguments that don't parse, give their text as `input`, never a mended object: annai doesn't run it, and tells her. A call whose pieces came and that you never yielded (the reply ended inside it) annai takes the same way, so yield pieces only for a call you mean to yield. Where the server gives a call no id, make one no two replies share, of at most 40 characters (`crypto.randomUUID()` is 36): Claude, should it take the conversation over, refuses a request that holds an id twice, and OpenAI's Chat Completions is reported to refuse an id over 40. For a model annai asks a summary of (Claude 5.5), Anthropic Messages yields the deltas alone: those words are a sign of life only, kept nowhere (spec §9.3).
- **A reply as it came** (a native; the keep-reasoning design §4): a protocol whose provider checks what it is sent back against what it returned (Claude 5.5's signed thinking) yields `{ type: 'native', content, covers? }` once, at the end of a reply that finished, with the reply exactly as the provider returned it (Anthropic Messages: the response's `content` array, a thinking summary's words left empty, as the API takes it back, the block's signature carrying the reasoning; Chat Completions: Claude's `reasoning_details`). Yield none for a reply cut short (`length`), a refusal, a tool call whose arguments didn't parse, or anything you couldn't rebuild exactly. annai keeps it beside the reply's parts for the rest of that turn only, never stores it, and sends it back only to the same endpoint and key, and the models its type's `nativeScope` puts in the scope of the model that made it: a request then holds a `{ type: 'native', endpoint, content, covers, prefix }` part first among its reply's parts, standing for the `covers` parts after it. Render its `content` in their place (Anthropic Messages), or beside them (Chat Completions puts `reasoning_details` on the reply's message); a type that renders it beside them yields `covers: 0` on its event (the default is all the reply's parts), so its whole size counts toward the turn's limit (`KEPT_SENT_MAX`, 360 KB sent in all) and the size estimates, not its size less the parts. A request may hold earlier steps' now blocks too, as text parts with `now: true`, each before a native: render one exactly as you rendered the request's `tail` then. Optionally give the type `nativeScope({ model, tunables })`, a string equal for the models of one endpoint that can read each other's natives (the default is one scope for all of them: Anthropic Messages has no function, as every Claude model there takes the others' blocks); annai adds it to the endpoint and key a native is kept for, so a model outside the scope gets exactly what it got before natives. Chat Completions gives the `cacheMarkers` prefix a model's id starts with, else the id itself, because one such endpoint (OpenRouter) serves other makers' models. There is no error kind to give for a refusal of what was sent back: annai reads any 400 on a request that sent natives as that, and asks the same model once more without them.
- **A provider's own tools** (spec §9.5): yield each step of a tool the provider runs itself (a search, its result) as `{ type: 'provider', block }`, the block as it came. annai keeps it in the reply and sends it back only to the model that wrote it. Where the provider runs such a tool only on the request after, when the reply also called one of annai's tools (Anthropic: a search or fetch beside a `tool_use` ends with no result), the type builds each request from what is stored so the provider's rule for that sequence holds whatever is stored (Anthropic Messages: the search runs when the message after that reply holds the tool results alone, and is left out of the reply when it holds anything else). Report how many calls it made as `usage.serverTools[usageKey]`, and its sources as `{ type: 'citation', url, title? }`. When the provider's terms ask a grounded answer shown as it came, as Google's for Google Search do, yield one `{ type: 'attribution', source, text, links: [{ url, title? }], html? }` at the end: annai keeps it beside the reply's parts, for the user alone, and shows it as a card, "From <source>", with `html` (the provider's own, such as Google's suggestion chips) drawn in a frame sandboxed without `allow-same-origin`. No protocol is ever sent it. Gemini API does both.
- **The request** may carry:
  - `tail`: the now block. Put it last, inside the final user message, after any cache marker, and declare `tail: true`. Without `tail: true`, annai adds it as the last text itself. A protocol with a rule that allows nothing after the tool results of a request may leave the tail out of that request, as Anthropic Messages does when it runs a server tool of the reply before; it does so only when that message holds the tool results alone: that request goes without the now block, and nothing else waits.
  - `cacheAt`: the index of the message where the previous turn began. A protocol that places cache markers marks that message's last block too, so the next turn finds the last turn's cache (Anthropic finds one only within 20 blocks of a marker; that message is from the turn before and holds no kept now block). Chat Completions does so only for the models its `cacheMarkers` tunable names (model-id prefixes; provider-openrouter sets `["anthropic/"]`), whose every content then goes as an array of blocks, and whose body carries a top-level `session_id`, a hash of the system text (the model id is left out: OpenRouter keeps stickiness per model, and a fallback between Claude models must keep the key), which OpenRouter uses as its sticky routing key (a turn's steps stay on one upstream account, so Claude's thinking is not dropped by another).
  - `toolChoice`: the name of a tool the model must call.
  - `logprobs`: how many alternatives to report for the first token, as `{ type: 'logprobs', top: [{ token, logprob }] }`.
  - `document` parts: PDFs, base64.
- **A paused turn** (the provider stopped early and wants the reply back) stops with `pause`.
- **A server that ignores `stream`** may answer with one whole JSON reply. Read it as the same events, in a stream's order, when the answer is `application/json` (and only then: NDJSON and `problem+json` are not whole replies): annai's Chat Completions and OpenAI Responses do. A connection that drops while you read it is `network`, as a stream's is: annai sees that itself (see Errors).
- **The reply you read** (`read`, and a speech type's `readTranscript`, `readSpeech` and `readSpeechStream`) is one annai made: the reply's headers over a body annai reads from the real one as you read it. Its bytes are the same and come as they arrive; its status is 200 (annai reads the real one itself), its status text and `url` are empty and it has no byte-stream (BYOB) reader. A cancel of it, or of its reader, reaches the real reply.
- **Errors:** throw a `ProviderError` with a kind (`auth`, `credit`, `rate`, `overloaded`, `context`, `network`, …) and the fallback will know what to do. In a call annai decides by where a failure happened, never by an error's words (a `run` type's own requests aside, below). It calls your request builders (`build`, `transcribeRequest`, `speechRequest`, `extraChars`, `uploadRequest`), a realtime type's `open()` and a model list's code (a protocol's own `list`, a provider plugin's `list(...)`) only with an address that parses: for one that doesn't (an empty one too) the call, the session or the list is a `bad-request` before your code runs, the user's to fix. A `run` type is left out, as it may need no address (the scripted model's is empty): its code and its `list` get the address as typed, and a `TypeError` its code's own `new URL` throws for it ("Invalid URL") is a `bad-request`, the user's to fix, counted nothing. A `new URL` that throws inside one of your request builders is your bug, counted by position as any error there is; in `open()` and in a provider plugin's `list(...)` annai reads an error as it does a tool's, so a `TypeError` that says the address is invalid isn't counted there.
  - **Annai's kinds, not counted:** a send annai makes for you that can't connect is `unreachable`. A reply whose body drops while annai reads it (an error reply's body too) is `network`, whatever you throw then (even your own `ProviderError`, say a `server` for a body you couldn't parse) and whatever the browser calls it. A Stop is `cancelled` and annai's time limit `timeout`, whatever is thrown as it stops (in a chat call a `cancelled` is read as a Stop: no other model is asked, and nothing counts as a failure); an `AbortError` or `TimeoutError` that annai's own signals didn't cause (your own timer's, say) is `cancelled` or `timeout` by its name too (a `run` type's `AbortError` aside, below), unless the reply's body dropped first (in Firefox the `res.json()` of the reply annai gives your `read`, cut mid-way, rejects with an `AbortError`: that is `network`, as annai reads that reply for you).
  - **Counted against your plugin:** any error that is no `ProviderError` (bar an `AbortError` or `TimeoutError`, read by its name above), thrown by `read`, `readTranscript`, `readSpeech`, `readSpeechStream`, `build`, `transcribeRequest`, `speechRequest`, `extraChars`, `classify`, `refusal` or `retryAfter` (those three get the error body as text: parse it inside a `try`), or by the code of a `run` type (bar a request of its own the browser couldn't make or finish, below). So is an `uploadRequest` that throws anything but a `ProviderError`, or gives a result with no `url` (a promise, say): uploads then stop at that endpoint until annai restarts (or its key or address changes, or a Test of that endpoint passes), and the photo goes as bytes. Each counted error is a `plugin.error`; three in a row, with nothing of your plugin working in between (a chat, speech or tool call that works, say; a photo upload that works doesn't count as working), switch it off (spec §5.5).
  - **Not counted:** a server's refusal of an upload, or an upload's reply you can't read (`readUpload`): the call then works, uploads stop there as above, and the photo goes as bytes. Nor an upload the link failed at once (annai's request not made, or its reply broken off before its 120-second limit): the photo goes as bytes and uploads stay on, so the next request tries again. Nor the model list (`listRequest`, `readList`; a crash in your own `list(...)` does count, `protocolList()` inside it included: see `list(...)` under "Model providers with code") or the upload sweep (`listUploadsRequest`, `readUploads`, `deleteUploadRequest`).
  - A `run` type makes its own requests, so annai has no place to tell their failures by: a `TypeError` in the browsers' own sentences for a request they couldn't make or finish ("Failed to fetch", Safari's "Load failed", Firefox's "NetworkError when attempting to fetch resource.", and the others listed in "Errors are answers" under "Tools Shiori uses"), or a browser `Event` with no words (a socket or an image that wouldn't load; in any other endpoint type's call it counts by where it happened), is the link's, an `unreachable` failure that counts nothing, as in a tool. A `TypeError` that only names a fetch (`this.fetch is not a function`) counts. An `AbortError` annai's signal didn't cause is read as the link's too, as annai can't tell Firefox's (for a reply a connection reset cuts while you read it whole with `text()`, `json()`, `arrayBuffer()` or `blob()`) from your own timer's: `unreachable`, counting nothing. Annai's signal is in `run`'s argument (`run({ …, signal })`): give it to your requests, as a Stop reaches your code only through it. A `run` type that means a Stop throws `ProviderError('cancelled')`, and one that means its own time limit `ProviderError('timeout')`. Throw `ProviderError('network')` for a connection of yours that drops in any other way (a stream you read that stops, say).
- **Optional parts:**
  - `classify(status, body)` can give a sharper kind for an error response.
  - `listRequest()` and `readList()` make "Fetch model list" work. A listed model may carry its `contextWindow`, `maxOutput`, `input` and its `reasoning` map (spec §9.3), as Gemini API's list does, and `loaded: true` for one a server you run has loaded now (the list says so).
  - `retryAfter(body)` gives the wait, in ms, an error response's words ask for, when no `retry-after` header or Google RetryInfo says (Gemini: "Please retry in 7h40m31s"). A rest over 10 minutes is said in words.
  - `refusal(status, body, c)` gives words for an error response that is the model declining, such as Gemini's safety block (a 400): the turn ends with them, stopping with `refusal`, and no other model is tried. Null for any other error. `c` is the call, so your type can keep what was blocked out of its later requests: Gemini API leaves the blocked message out of what it sends Gemini from then on, kept by a fingerprint in its own settings.
  - `uploadRequest({ endpoint, key, tunables, bytes, mediaType, name, expiresInSeconds })` and `readUpload(json)` let photos go to the provider's files API (spec §4.8). annai uploads each photo once, sets it to expire after 48 hours, uploads it again when it expires or the provider no longer knows it (classify that error as `upload`), and sends the bytes instead if uploading fails (one the link failed at once leaves uploads on for the next request; one that hangs until its 120-second limit, or is answered 408, 429 or with a server error, holds them until a reply there that calls no tool answers a request that sent a photo's bytes (or a restart, a new key or address, a Test that passes), its photo going as bytes there from then on; a refusal, a redirect, an unreadable reply or the plugin's own failure stops them until annai restarts, the key or address changes, or a Test passes). Image parts then carry `fileId`: send that instead of the bytes. A user can turn uploads off on the provider's page, per ability (the `uploads` tunable). Default it to `false` where the servers your protocol reaches don't take uploads from a browser, as with `keep` below: Anthropic Messages does, since Anthropic's `/v1/files` answers the browser's CORS check with 400 and no `Access-Control-Allow-Origin` (checked 2026-11-13), and a user whose server does take them turns the switch on. Check with the browser's own preflight (an `OPTIONS` request with `Origin` and the headers you send), not a request from a server.
  - Where the provider keeps files **until they are deleted** (OpenRouter), also give `deleteUploadRequest({ endpoint, key, id })` (`{ url, headers, method: 'DELETE' }`: a 2xx is done, and a 404 is too when the file came from a list; Test's delete of the photo it just uploaded takes only a 2xx), `listUploadsRequest({ endpoint, key, cursor })` (`{ url, headers }`, a GET for a page of the files the key can see, after `cursor`, null for the first) and `readUploads(json)` (`{ files: [{ id, name, createdAt }], cursor }`: `createdAt` in ms, `NaN` when unknown; `cursor` null on the last page; throw on a list you can't read). annai then deletes its own uploads there 48 hours after each, from that list, by the name it gave them (`annai-<16 hex>.<ext>`, or `annai-test.png`), at start, on coming online and once a day while annai is open, and all of them as the key, the address or the provider goes, at Erase and when the switch goes off (spec §4.8). A 401 or 403 on the list or a deletion stops uploads there until annai restarts, or a new key or address, or a Test that passes; a list you can't read (a 404 or any other 4xx but a 408 or a 429, too; a body that breaks off is no answer, which waits) stops them until annai restarts or a Test reads it. Default `uploads` to `false` for such a type, and turn it on in the description of a provider whose list you read: the switch shows only there. Chat Completions does this, for OpenRouter.

### Kept turns

A protocol whose server can keep a conversation's turns, so the next sends only what is new, says so with `keeps: { name, days, hours, provider?, holds?, note?, perModel? }`: who keeps them, for the switch's words (Gemini API's: "Let Google keep the conversation between turns: sends less each time."); the longest the server may keep a turn (annai tracks each that long, to delete it; OpenAI keeps one at least 30 days, so 35); and how long after a chain's first turn annai continues it (the shortest any key keeps a turn, less a margin: Gemini's 55 and 23; OpenAI's 35 and 29 days). A chain that points at photos annai uploaded ends sooner, an hour before the earliest of their uploads expires. `provider` names the plugin the words are for: another provider that only speaks the protocol (a custom address) gets its own name and no claim about how long, and `holds` ("at least 30 days") is what the page says about how long a turn is kept on any key (else it tells a free key from a paid one); `note` is one more sentence for the page (OpenAI: its dashboard shows stored responses to the organization's other members). `minLife` (ms) says a kept turn is never gone within that time of its chain's first turn: one that is may mean the server isn't keeping what it was told to (OpenAI with Zero Data Retention), so annai asks it first, with `lookRequest({ endpoint, key, id })` (`{ url, headers }`, a GET: 200 it has the turn, 404 it hasn't). It hasn't: annai keeps nothing there until it starts again. It has: the error was passing, and the same chained call is tried once more. `perModel: true` says only the model that made a turn can continue it (OpenAI: annai then matches a turn only for the same model). A protocol's `keep` tunable should default to false when its servers are not all known to honor the feature, and the provider that does turns it on in its ability (provider-openai: `tunables: { keep: true }`). It must place the now block itself (`tail: true`): annai's own tail would change the last message every turn, and nothing would ever match. annai does the rest, because only it sees trips, removals, Erase and the key:

- **Which calls:** only a conversation's own turns, Main's and Koe's, while the ability's `keep` tunable is on (the switch on the provider's page) and the provider has a key (without one, annai could not delete what is kept). Those calls carry `keep: true`; every other call, a one-off (utility, a quick decision, Test, Try this model), doesn't, and must keep nothing (Gemini and OpenAI: `store: false`). Warm housekeeping is the one other call that keeps: when the conversation has a live chain on the same model, it continues it (`kept` is set, `keep: true`), so the provider's cache sees the same prefix, and annai deletes its response straight after and records nothing; with no chain it keeps nothing. Its conversation may end with the turn it continues, so `kept.from` can be `request.messages.length`: send only the system prompt, tools and the now block (the tail).
- **Your side:**
  - With `keep`, have the server keep the turn, and yield `{ type: 'kept', id }` as soon as it names it, before any output (or from the first event that carries it, if a proxy drops the first), and for a failed one too: the call deletes what it kept. Not when the server says it did not keep it (OpenAI with Zero Data Retention answers `store: false`). annai writes the id down at once, so a page closed meanwhile still knows it, and deletes it at the next start.
  - If the server echoes the turn it continued, and it is not the one you sent (a proxy that drops the field), throw a `forgotten` error with `noChain: true` after yielding `kept`: annai sends the conversation whole, deletes the stray response, and keeps nothing at that address until it starts again.
  - With `kept: { id, from }`, continue that turn (Gemini: `previous_interaction_id`; OpenAI: `previous_response_id`) and send only `request.messages.slice(from)`, with the system prompt, tools and the now block as always. Work out names and turns from the whole conversation all the same.
  - Classify the error for a turn the server no longer has as `forgotten`. annai then sends the conversation whole to the same model, once, as it does after a chained call's `bad-request`. On a call that continued nothing, annai reads `forgotten` as `not-found`.
  - `forgetRequest({ endpoint, key, id })` gives the server's delete call for one turn: `{ url, headers, method: 'DELETE' }`, to the ability's address. annai counts a 200 or a 404 as done, and a 429 rests that address as long as it asks.
- **annai's side:** it remembers each kept turn by its id, its trip and fingerprints of the messages sent (never their content), on this device alone, and matches the longest one the new request begins with, then its reply, within `hours` of its chain's first turn (src/core/llm/kept.js says why). It keeps a turn only if, when it is recorded, its provider, key and address, switch and trip still allow it; otherwise the call deletes it at once. It deletes them when the user removes their trip, the provider or everything, changes or removes the key or address, or turns the switch off, only ever with the key and address that made them. Deletions wait for a connection, and each is in the trace. A photo the chain points at that the provider can't find (`upload` or `image` on a chained call) sends the conversation whole, as a forgotten turn does, and queues the old chain for deletion. A kept turn's id is never in the trace, whatever the provider repeats in an error. The print of the key and address includes the endpoint's extra headers (OpenAI's project and organization), so a changed one keeps nothing of the first's.

### The languages the user speaks

The user lists the languages they speak, and the one Shiori answers in, in Settings → Shiori (spec §10.9). annai tells every model the words ("The user speaks English and Japanese; they may switch between these. Answer in the language they used…") in the instructions it gives a live protocol (`setup.instructions`) and in Shiori's system text, so your code adds none. What your code may add is the protocol's own language fields, from plain data:

- **A transcription type** gets `languages` beside `audio` in `transcribeRequest`: `{ spoken: Language[], answer: Language | null }`, empty `spoken` until the user has chosen. A live type gets the same as `setup.languages`.
- **A `Language`** is `{ id, name, locale, iso, live, google }`: annai's id (`ja`), its English name, a BCP-47 tag for browsers (`ja-JP`), the code Whisper-style models take (`ja`; ISO 639-1, or 639-3 where OpenAI takes it), Gemini Live's code (`ja`, `zh-Hans`) and Gemini's transcription tag (`ja-JP`, `cmn-Hans-CN`; null where it has none).
- **All of them or none.** A hint that names only some of the languages listed (a language the provider has no code for left out) biases the transcript against the rest: send none then. `live` and `google` are null where a protocol has no code for a language.
- **A provider may refuse the field.** Read a refusal that names it, send the request again without the hint, once, and remember that for the model (a live protocol's `reopen()` is called up to twice before a session is ready, for two fields).
- **Send what the provider takes, and no more.** A field that takes one language (Whisper's `language`) gets one only when exactly one is listed; several are better left to the model to detect than cut to the first. A voice API that takes none is sent none: the text decides. A tunable the user typed by hand (`language`) wins over the setting.

### Audio formats

Speech travels in the smallest format both the phone and the provider handle (spec §10.6). Your protocol and your provider description say what that is, as tunables. annai reads them; your code only names files and formats.

- **Formats are named by file kind:** `ogg` and `webm` (Opus), `mp4` and `aac` (AAC; `aac` is ADTS), `mp3`, `flac`, `wav`. On a voice's side, `opus` is OpenAI's name for Ogg Opus.
- **`audioIn`** (a transcription type, or a chat type that takes `audio` parts): what it takes, its preferred first. annai sends the first, in its codec order, that the phone makes: Opus, then AAC, MP3, FLAC, WAV. Within a codec, your order wins. Always include `wav`: annai makes WAV itself, so it's the format that always works.
- **`audioOut`** (a voice type): the formats `response_format` (or your equivalent) can ask for. With your `format` tunable set to `"auto"`, annai puts the smallest one the phone plays in `tunables.format` before calling `speechRequest`. Still treat `"auto"` as your default, as an older annai leaves it as it is.
- **In a description,** set them per ability where the provider differs from the protocol, as the official ones do:
  - Groq's transcription takes `["webm", "ogg", "mp4", "mp3", "flac", "wav"]`;
  - Gemini, through its own API (the Gemini API type), all of them, so no phone sends it WAV; Chat Completions takes only `["wav", "mp3"]`, as OpenAI's and Gemini's compatible endpoints do;
  - OpenRouter's voices give `["mp3"]`, except the ids its `pcmOnly` names (`["heygen/", "google/"]`: the prefixes of voices that answer only raw PCM, a 400 for MP3 or WAV), which are asked for PCM and played as WAV, or streamed with the Stream switch on (see Streamed voices; the voice probe, 2026-11-19).

  A user can change them on the provider's page, per ability or model.
- **What your code gets:** an `audio` part's `mediaType` (`audio/ogg`, `audio/webm`, `audio/mp4`, `audio/aac`, `audio/mpeg`, `audio/flac` or `audio/wav`), or a transcription's `audio.mediaType`. Name the file or format for it, as Chat Completions does (`audio/mp4` → `m4a`).
- **When a provider refuses** a format it was said to take, annai asks again in WAV (a transcription after any bad request; a chat model when the 400 names the audio or its format), and keeps sending that model WAV until it restarts if WAV works. A voice that refuses its format is asked for MP3, then WAV, where its `audioOut` has them. So keep `classify` from turning such a refusal into another kind.
- **A failed upload** (network or server) is sent again with the very same bytes: don't change the audio between attempts.

### A voice's voice and style

A voice model has a **voice** and a **style**, saved on its page (spec §10.1) and sent with every request, so every sentence has the same voice. No language goes with it: a voice made for one language (Kokoro's `af_heart`; Voxtral's English voices too, judged by clip length) reads every sentence in it, whatever its language. A voice type reads them from its tunables, which the model's values override the ability's:

- **`voice`**: the provider's voice name or id (OpenAI's `marin`, Google's `Sulafat`, a Fish Audio library voice id). Send it whenever it is set. A provider that is sent none may pick a voice for itself, and some pick another speaker for each request (Fish Audio's free voice on OpenRouter does, as the user heard and two calls on 2026-10-22 bore out), so a description gives every voice model one.
- **`style`**: a few words on how she should sound (`young, cheerful and lively, yet calm and gentle`): whitespace collapsed, no trailing punctuation, at most 200 characters, sent only when it isn't empty, so the request stays small and the same each time. A user's own `instructions` tunable (its name before the Style field, never in a description) wins over a description's `style`. Each protocol sends it its own way: OpenAI's Speech API as `instructions` (the OpenAI-compatible type reads the older tunable name `instructions` too; OpenRouter passes it to Gemini and puts it in square brackets before Fish Audio's text); Gemini's voice as the `speech_metadata` annotation `{ "type": "speech_metadata", "style": … }` on the text of Gemini 3.8 TTS, whose guide has delivery there, and in the text (`Say <style>: …`) for the 2.5 and 3.1 models, which read their text: only a few plain words go there (no colon, sentence or tag they might say aloud), else no style.
- **`styled: false`**: this voice can't take a style (OpenAI's `tts-1` and `tts-1-hd`, Kokoro, Speaches, and OpenRouter's vendors other than OpenAI's mini TTS, Gemini and Fish Audio). A type must not send one then, and the model's page says it is kept, not sent. Unknown (not set: any server's own list, a model added by id that its list doesn't have, or one added with no list to read), a style is sent when one is set, and annai asks again without it, once, when the server answers a 400 naming `instructions` (the call's `unstyled` option, `styled: false` for that call; remembered until annai restarts). Honour `styled` in your own type's style, and the `unstyled` call sets it.
- **`voices`**: voices to suggest in the Voice field, as a list of strings (a tunable, such as a model list gives: OpenRouter's `supported_voices` become it, with the first warm or neutral one (else the first) as the model's `voice`, and an entry that lists none takes its base's, the id before the last `:` of its slug, when the list has that id with voices (`heygen/heygen-voice-1-turbo:free` plays with `heygen/heygen-voice-1-turbo`'s); a voice added by id (its case ignored) that its ability's list has starts as the list's Add starts it, annai reading the list for the add; if the connection changed during that read, it starts with the ability's voice instead), or on the type itself as `voices` (Gemini's 30). The field takes free text too; the Tunables (JSON) of the model page keeps `voices`, editable. Where the names of a listed model's voices say their language (`cs-CZ-Grant`, `fr_marie_neutral`, `aura-2-ama-ja`), annai starts it in one the traveller speaks (Shiori's fixed language, then theirs in order, then English): with your list's `voice` when that is in it, else with a voice that is, one whose name says neutral first.
- **The cost:** a type may give `extraChars(spec)`, the characters a request carries besides the text (the style, which OpenAI, Gemini and Fish Audio bill as input; OpenRouter adds 3 to a Fish Audio model's), counted with the text in the cost estimate.
- **Emptying a field** on the model page means the model's default, not none: a description's voice or its list's, else the ability's (the provider page's Tunables), else the type's. A voice is sent whenever there is one; an OpenAI-compatible voice sends none with `"voice": null` in the model's Extra request fields (its voice is the body's `voice`), which only a maker that takes no voice accepts (Fish Audio's and ByteDance's; HeyGen, Google, xAI, Mistral and Kokoro answered 400 to none in the probe of 2026-11-20), and the note under Voice says so only on such a voice.
- **Extra request fields:** annai merges them into a chat type's body itself, but a voice type builds its whole request, so it merges them: the ability's (`endpoint.extraBody`), then the model's (`model.extraBody`), over its body with `helpers.mergePatch(body, extraBody, { append: true })`, as annai's OpenAI-compatible and Gemini voices do, so a key ending in `+` appends to a list as it does in a chat request (spec §9.4). They come with their nulls, and merged so, a null removes that field from the request and appends nothing under a `+` key: `"voice": null` is how an OpenAI-compatible voice sends none, to a maker that takes none.

### Streamed voices

A voice type can stream (G3): give `readSpeechStream(res, c)`, an async iterable of `{ pcm, rate }` (16-bit PCM in an `Int16Array`, as the reply arrives), beside `readSpeech`, which stays for a whole clip. Gemini API's voice does, and its `readSpeech` reads the same stream whole into one WAV clip. So does the OpenAI-compatible voice: its Stream switch shows only where a provider's description names `stream` (OpenRouter's voice ability, which reaches Fish Audio's voice and the PCM-only ones), or where it is already on, and starts off. Switched on, it asks for raw 16-bit PCM and plays it as it comes, at the rate the answer's Content-Type names (`audio/pcm;rate=44100;channels=1`, OpenRouter's); a whole one becomes a WAV clip. An answer naming no rate, or one outside the rates voices use (8, 16, 22.05, 24, 32, 44.1 and 48 kHz), or a channel count other than 1, or any other parameter or name for raw audio (`encoding=…`, `audio/L16`), fails that voice: the next one speaks.

- **annai asks for a stream** only once a tap has unlocked sound and the phone's player streams, and only while the voice's `stream` tunable (its model's, else its ability's) isn't `false`. Otherwise it calls `readSpeech`, as for any voice: build one request that works for both.
- **Time limits:** the first piece must come within the voice's wait (Settings → Models, "Wait for the voice"), and then no gap may be longer. A stream that fails partway is a failed clip: the trace counts it once, as that voice's failure (a failed line has no cost), and the next voice says the whole sentence.
- **It never stutters:** annai holds the pieces until the rest, at the rate they arrive, will be in before playback reaches them, then plays them through the stream player (the one live sessions use). On a good connection that's about a second; on a weak one it waits.
- **G.711 and WAV:** a provider that sends μ-law or A-law is decoded with `annai.helpers.g711`; `annai.helpers.wav` writes (and reads) a WAV clip.
- **`choices`** (any type): tunables the provider's page offers in words, `{ tunable: { label, options? } }`. With `options` (value → its words), one of them; without, a switch for a tunable that is on unless `false`. Gemini API's voice offers its sound (`format`: full quality or phone quality) and `stream`. A choice whose tunable your type's own `tunables` have `false` shows only on the pages of abilities whose provider description names that tunable (any value), or where it is already on (so it can be turned off): a protocol many servers speak can offer what only some of them do. The OpenAI-compatible voice's `stream` is one: OpenRouter's description names it (`false`, so it starts off), and no other provider's page shows it unless it is on there.

### Realtime voice protocols

A realtime protocol speaks to a model that hears and talks in one stream over a WebSocket, such as Gemini Live (`plugins-official/gemini-live`) or OpenAI Realtime (`plugins-official/openai-realtime`). annai opens the socket; your type builds its address and drives it. A provider's ability of kind `realtime` uses it, and Koe talks through it.

```js
export function activate(annai) {
  const { base64 } = annai.helpers;
  return annai.providers.register({
    type: 'my-live',
    name: 'My live voice',
    realtime: true,
    made: true,                               // it emits { type: 'made' } for each of her turns (below)
    tunables: { voice: '' },
    audio: { in: [{ format: 'pcm16', rate: 16000 }], out: [{ format: 'pcm16', rate: 24000 }] },   // preferred first
    open: ({ endpoint, key, tunables }) => ({ url: `${endpoint.baseUrl.replace(/^http/, 'ws')}/live?key=${encodeURIComponent(key)}`, protocols: [] }),
    attach(socket, { model, tunables, setup, emit }) {
      let ready;
      socket.on((data) => {                     // a string, or bytes
        const m = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
        if (m.ready) ready();
        if (m.audio) emit({ type: 'audio', data: base64.decode(m.audio) });
        if (m.said) emit({ type: 'said', text: m.said });
        // { type: 'heard', text }, { type: 'tool', id, name, input }, { type: 'turn', end: 'complete' | 'interrupted' },
        // { type: 'usage', usage: { input, output, audioIn, audioOut, image } }, { type: 'goaway', ms }, { type: 'made' }
      });
      socket.send(JSON.stringify({ setup: { model: model.providerId, instructions: setup.instructions + '\n\n' + setup.context, tools: setup.tools } }));
      return {
        ready: new Promise((r) => { ready = r; }),
        audio: (chunk) => socket.send(JSON.stringify({ audio: base64.encode(chunk) })),   // 16-bit PCM at setup.audioIn's rate
        activity: (edge) => socket.send(JSON.stringify({ activity: edge })),                // 'start' or 'end' of someone speaking
        text: (text, { interrupt } = {}) => socket.send(JSON.stringify({ text, interrupt })),
        image: ({ mediaType, data }) => socket.send(JSON.stringify({ image: { mediaType, data } })),
        answer: (id, name, output, { silent } = {}) => socket.send(JSON.stringify({ answer: { id, name, output, silent } })),
      };
    },
    classifyClose: (code, reason) => (/bad key/i.test(reason) ? 'auth' : null),
  });
}
```

- **What annai does around it:**
  - It calls `open()` only when the ability's address parses: for one that doesn't, the session is a `bad-request` before your code runs (see "Errors" under "Protocols (endpoint types)").
  - It opens the socket at the address `open()` gives, only at the origin of the ability's address: `wss:` for an `https` address, `ws:` only for `localhost` and `127.0.0.1`. Any other is refused before anything opens. A socket can't follow a redirect, so the key reaches only the provider.
  - It calls `attach()` once the socket is open. Set `socket.on()` there: messages before it are dropped.
  - It waits for `ready` (15 s), then hands the session to Koe. If the provider refuses the session in words before then (a key, a model, a field), reject `ready` with a `ProviderError` (`annai.helpers.ProviderError`) of the right kind and its words: the session ends with them, the key blanked, and it doesn't count against your plugin. The other endings before `ready`: 15 seconds without it end the session as "The live session didn't start in time."; a socket that closes before it opens, as "annai couldn't reach <host>."; a browser that refuses `new WebSocket` at once, as "annai couldn't open a live session with <host> (<the error's name>)."; a close after the socket opened, as the close's kind and words (below); and anything `attach()` throws, or `ready` rejects with, that isn't a `ProviderError`, as "<your type's name> couldn't start a live session", kept in the Trace, and counted against your plugin only when it is a crash. Before `ready`, a close may ask for one more try: `reopen(code, reason, tunables)` gives the tunables to open with (Gemini Live answers v1alpha's proactive audio, refused on v1beta, so).
  - It reads a close into an error kind: your `classifyClose` (one that throws reads as none, and what it threw is your plugin's, counted when it is a crash, as any throw of your live code is), then annai's (a refused key is `auth`; quota `rate`; 1008 or "not found" `not-found`; 1011 `server`; anything else `network`).
  - It prices each `usage` you emit (one per turn) by the model's prices, `audioIn`, `audioOut`, `cacheReadAudio` and `cacheReadImage` (cached audio and image tokens, else priced as `cacheRead`) and `image` (image and video tokens) among them, and counts it in Spend per day. Once the session has closed, what you emit reaches no one: a timer of yours that fires late is harmless. It traces the session's life as `live.session` entries, with the data both ways, and never its address, subprotocols or key.
  - A crash in your code counts against your plugin, as for any live protocol. annai reads what a call of yours throws, `ready`'s promise, and the promise your `socket.on` handler or a driver's method returns: what one rejects with is in the Trace, and counts when it is a crash. A session that is ready, a message your handler takes, and a driver call that returns (a promise once it resolves) each end your plugin's run of failures, so a crash now and then in sessions that work never adds up. A `ProviderError` the `socket.on` handler throws (not one its returned promise rejects with, which is in the Trace) is kept nowhere and ends nothing; reject `ready` with it, before the session is up, to end the session with its words. What your `close()` throws is kept as any throw of yours is, and never keeps the session open: annai closes the socket and the session ends all the same.
  - Your plugin stopping (the user turns it off, annai switches it off after repeated errors, an update or a removal), or another plugin taking your type name, ends each open session of your type then: annai calls your `close()`, if it has one and the session's socket had opened (your `attach` ran), and closes the socket, and the session ends as `type-missing`, its protocol out of use (`ready` rejects with it if the session wasn't ready yet), so what you emit after it reaches no one. Koe goes on as after a drop: with your plugin stopped, its next connection finds no protocol running, so the next tap opens the next model in Koe · Live, or Koe · Chat.
- **A sign of life:** a socket whose link has died stays open and says nothing, so while your server owes something annai ends the session as dropped when no message at all comes, whatever it says, for 3 s (an edge of the user's unanswered) or 5 s (more of hers), each with the time the bytes sent need on a slow link on top; every message starts the wait again for what is still owed, so a message you only receive counts too. Owed: an answer to `activity('end')`, and to `activity('start')` where your type says `echoes: true`; her words, sound or a call after an answer to a tool call without `silent` (the calling turn's own end is not one of them); and, where your type says `made: true`, the rest of a turn from its `audio` until its `made`, its `turn` or a call, so a server that may be quiet for 5 s in the middle of a turn not yet all made has to send something meanwhile, or not say `made`. A tap, or the user's next words, ends what was owed of hers. A start within 1.5 s of an end still unanswered is the same question with a pause in it: nothing is waited for until that turn ends too.
  - **What pays for an edge.** With `echoes: true`, your server answers each `activity('start')` and `activity('end')` with a message of its own at once, the start's ahead of the sound (as Gemini's `voiceActivity` does), and your protocol emits `{ type: 'echo', edge: 'start' | 'end' }` for each. `echo` is annai's own, told to no listener, and it is all that pays: not another message, however it looks. An answer to an end that comes once the user has stopped pays every edge (a server may take two turns close behind each other as one). The echo of a start that comes after such an answer means that an end is owed again (that turn was still on its way up), and the session ends if none comes. Her sound, words or a call pay the end too, once the start before it is answered (what she was still saying as the user spoke over her comes before that). `echoes` is needed beside the event: annai must know before any message comes whether a start is answered, so a session's first words are watched. Without `echoes`, any message pays one edge, the oldest first, and you emit nothing for it.
- **Every session is a fresh one:** annai picks none up again, after a drop, a `goaway` or a pause: `setup.context` holds the conversation's last lines, and what she hadn't answered goes in again. So your protocol needs no way to resume (until 2026-12-22 `setup.resume` held a handle you had emitted as `{ type: 'resume', handle }`; the event is passed over).
- **Audio:** `audio()` gets 16-bit PCM at `setup.audioIn`'s rate, and `audio` events carry it at `setup.audioOut`'s. annai streams only speech: `activity('start')`, the audio, then `activity('end')` at the end of the sentence, from its own end-of-sentence detector. Nothing is sent while nobody speaks.
- **Cut off:** when the user's voice or an immediate note cuts Koe off, `activity('start', { playedMs })` and `text(t, { interrupt: true, playedMs })` say how much of its turn was heard, and a tap on Shiori, which says nothing more, calls `cut(playedMs)`: for a protocol that cuts its record of the turn there (OpenAI Realtime's truncate). Gemini Live cuts its turn itself, and needs none of them.
- **Answers:** annai answers every tool call at once. `silent` means "say nothing more for this answer" (Gemini's `scheduling: "SILENT"`, without which it adds a filler turn).
- **Audio formats:** `audio` lists what your protocol takes and gives, preferred first; a tunable `input` or `output` that names one of them (`pcm16`, `pcmu`, `pcma`) chooses it instead, and the session says which (`audioIn`, `audioOut`). Either way annai speaks 16-bit PCM at the format's rate: a G.711 format is yours to code at the wire, as OpenAI Realtime's `audio/pcmu` is (annai's microphone then sends 8 kHz).
- **Cutting in:** `activity('start')` while Koe speaks, `text(…, { interrupt: true })` and `cancel()` cut her off; the first two may say how much of her turn was heard (`playedMs`). Gemini does it on its own (`interrupted`, which Koe expects after the cut turn's tool calls already on their way: that order is not yet measured on the real service); a protocol whose server doesn't must do it and emit `{ type: 'turn', end: 'interrupted' }` itself, once nothing more of the cut turn can come (OpenAI's `response.done` for the response it cancelled, or its refusal of a `response.create` that was cancelled first, which gets none), not as it sends the cut: a tool call that comes after `interrupted` is taken for a new turn of hers, so a card in it passes on the notes in flight, the one that cut her too (a card in the cut turn passes none, and so does one in a turn begun after a tap, which is cut from its start until the next input). A cut of a turn all made, its voice still playing, has nothing more to come and emits it at once. Emit `complete` when the turn's voice would have finished playing, not when the server has sent it all: annai plays audio as it comes, and a cut before then ends the turn as `interrupted` alone. But a reply's first event comes after the `turn` of the reply before it: where the next reply begins first (an answer to a line the user typed while her voice plays, which doesn't cut her), emit the earlier turn's `complete` before anything of the new one. annai plays the new voice after the old, and a turn of hers that was open as an input went in answers nothing of that input, so a new reply whose sound landed in the old turn would be no answer, and the 8-second rule would give the input to a fresh session. A protocol built before this duty (its turn ended by its own clock, after the next reply began) can get that fresh session for a line the user typed while her voice played: when the new reply's own end, by that clock, comes more than 8 seconds after the line (sooner, that end answers the line and the two replies merge into one line, as in an annai from before). Her answer then comes twice (once in the old turn, once from the fresh session) only if her earlier voice has played out by the time the fresh session opens; otherwise her line is cut there and the answer comes once. Both official protocols meet the duty, so `api` stays 1.
- **All made:** emit `{ type: 'made' }` once the turn being made is all made: its sound, words and tool calls all sent, nothing more to come for it (Gemini's `generationComplete`; OpenAI's `response.done`, unless cancelled), and say `made: true` in your type. Once a turn is all made and its calls are answered, annai ends it there, in the same tick: after a call annai answers without `silent` (any tool but `tell_kokoro`, `show`, `ask`, `already_told` and `sleep`), what she says next is a turn of its own, owed like the answer to a text (8 s, then she is asked once more), and the calling turn passes no note on (her continuation does). So `made` for the calling turn must come before the continuation's first sound, and its `turn` before the continuation's first event (see Cutting in: one that came inside the continuation would end it early, her line in two); that `turn` is passed over, and no `turn` that ends a turn that goes on, nor any `interrupted`, is taken for her answer to anything. `made` comes before her voice has played, and is not her turn's end (`turn` still says that). annai then counts her turn heard whole only once it is all made and played past her last loud sample (the end of her last 20 ms frame at -40 dBFS rms or above; the quiet tail real replies end in, a median 300 ms, still queued in her player, is not sound she has left to say): a tap, a close or the user's turn in a pause of her sound, the provider still making the rest, is a cut, and the note she was saying is shown; and the user answering after all of it has played (or only its quiet tail is left), before her `turn`, gets no copy of it; a turn whose tool calls are answered, which may never get its `turn`, ends once all made, not 2 s past her sound. When the connection drops, a turn all made is said to its end and annai connects again after it; one still being made is cut there. A type without `made: true` keeps the older rule: all played is heard whole at a tap, a close or a drop (which cuts a turn that has not ended, unless all its sound has played), the notes she was saying as the user's turn begins are shown, and a turn whose calls are answered ends at its `turn`, or 2 s past her sound. An annai from before `made` ignores both, so a plugin that sends it needs no newer `api`.
- **OpenAI Realtime, the second example** (`plugins-official/openai-realtime`), differs from Gemini Live where the APIs do:
  - the key goes as a subprotocol (`open()` gives `protocols: ['realtime', 'openai-insecure-api-key.<key>']`), not in the address;
  - turns are by hand (`turn_detection: null`): `activity('end')` commits the audio and sends `response.create`;
  - a response arrives faster than it plays: a cut-in sends `response.cancel` while the response is still being made, and `conversation.item.truncate` where the player says it stopped (`playedMs`, for the newest response's audio; older audio, and all of it without `playedMs`, where the clock says); the cut turn's `interrupted` comes with the cancelled response's `response.done`, after the calls of it already on their way, or with OpenAI's refusal of a `response.create` that was cancelled first (at once where nothing was being made, only played); `complete` waits for the voice to have played by the clock, or comes as the next response is created, if that is sooner;
  - OpenAI makes one response at a time, so what annai sends while one is being made waits, in order, for it to end; a silent answer is a `function_call_output` with no `response.create`;
  - errors are `error` events; before `session.updated` they reject `ready`; after, a refused `response.create` (named by its `event_id`) ends that turn with nothing said, and the queue moves on;
  - a session lasts at most an hour: it emits `goaway` after its `renewMinutes` (55), and Koe starts the next.
- **The stand-in** (`test/fakes/realtime-server.js`) speaks Gemini Live as it was measured to, and OpenAI Realtime as its docs describe it, for your tests: `startRealtimeServer({ flavour: 'gemini' | 'openai', key, turns })`.

## Backup places

A backup place keeps annai's backups somewhere else: a git repository, a bucket, a folder on a server. annai builds each backup (a Backup of everything, spec §12.2) and decides when; your type only moves it. annai's own GitHub and Forgejo / Gitea types are plugins too: see `plugins-official/storage-github/` and `plugins-official/storage-forgejo/`.

```js
export function activate(annai) {
  const { TargetError } = annai.helpers;
  return annai.storage.register({
    type: 'my-place',                    // lowercase letters, digits and dashes
    name: 'My place',
    stores: 'file',                      // "tree": the archive's files, unpacked; "file": the archive file itself
    fields: [{ key: 'url', label: 'Address', placeholder: 'https://…' }],
    secret: [{ key: 'password', label: 'Password' }],
    where: (config) => config.url,
    async check(c) { return { note: 'Works.' }; },
    async list(c) { return [/* { id, at, device?, label? }, newest first */]; },
    async put(c, archive, o) { /* … */ return { id, at }; },
    async get(c, id, o) { /* … */ return blob; },
  });
}
```

- **`c`** is `{ config, secret, device: { id, label }, app }`. `secret` holds what the user typed in your `secret` fields. annai keeps it in its secrets store, never in files, backups or the trace.
- **`put(c, archive, o)`** gets `archive = { blob, name, manifest }` and `o = { base, maxUpload, signal, onProgress }`.
  - **Single writer:** refuse with `new TargetError('newer', words, { remote })` when the place's newest backup is neither `o.base` nor one this device made (`c.device.id`). annai then asks the user.
  - **Size:** refuse with `TargetError('large', words, { bytes })`, before uploading anything, when you would send more than `o.maxUpload` bytes.
  - **Progress:** call `o.onProgress({ phase: 'uploading', done, total })` as you go, and stop when `o.signal` aborts.
  - **Whole files** (`stores: 'file'`): annai names the file (`archive.name`, made with `annai.helpers.backupFiles.name`), encrypts it when the place says so, checks its size and the place's newest backup before calling `put`, and deletes this device's older backups with your `delete`. Your `list` turns file names back into backups with `annai.helpers.backupFiles.parse(name)`, which returns null for other files. `put` only stores the file.
- **`get(c, id, o)`** returns the backup as an annai archive file (a `Blob`), which annai opens on its import screen.
- **`peek(c, id, o)`**, optional, for a `stores: 'tree'` place: returns the backup's `annai-archive.json`, parsed, and nothing else, in a few requests however many files the backup has (the Forgejo place makes two, the GitHub place one). `o` is `{ signal }`; stop when it aborts. annai previews a backup with it (the trips, their sizes and dates) and calls `get` only when the user imports, so a place that keeps the unpacked files should have it. Without it (or if it isn't a function), annai calls `get` first. `get` still returns every file the manifest names, and **its archive must carry the same manifest `peek` returned**: annai refuses the backup if it differs, since the user chose what to import from the preview. annai checks each file against the manifest's hash as it imports. Read up to six files at a time in `get`, and call `o.onProgress({ phase: 'downloading', done, total })` for "Getting files: 120 of 650".
- **`check(c)`** tests the place for Save and test, and returns `{ note }`, the words shown.
  - **Fields left empty:** a place that can find one (the Forgejo place finds the repository from the token) returns it as `config` too, such as `{ note, config: { repo } }`. annai keeps it as the place's own setting, so later calls get it.
  - **Several to choose from:** refuse with `new TargetError('setup', words, { choices: [{ label, config }] })`. The place's screen shows a button for each, which fills in its `config` and tests again.
- **`delete(c, id)`**, optional, removes one backup.
- **`browserAccess(origin)`**, optional, returns `{ text, code }`: what the place must allow for annai at that origin (CORS rules, server headers). The place's screen shows it, with a Copy button.
- **Read every answer with `annai.helpers.readAnswer(res, 'json' | 'text' | 'blob' | 'arrayBuffer', where)`.** Whatever is wrong with an answer (not JSON, cut off, over 8 MB of text) becomes a `TargetError`, so a broken or hostile server never counts as a bug in your plugin. `annai.helpers.xml.elements(xml, name)` and `.text(xml, name)` read XML answers in one pass, and never throw.
- **Errors are answers:** throw a `TargetError` with a kind and plain words, in English (a hold and the log keep them), with the screens' words as `shown` when you have them (`new TargetError('auth', message, { shown })`; see "Translations"). A hold keeps your `shown` with its language, and shows it only on screens in that language:
  - `auth`, `refused`, `missing` and `setup` need the user, so annai shows a card once.
  - `rate` (with `retryAt`) and `other` are tried again later.
  - A `TypeError` and the like count as a bug in your plugin, bar the browser's own fetch and address sentences, and a browser `Event` with no words (as under "Tools Shiori uses", "Errors are answers").
- **Send every request through `annai.net.fetch`,** so the trace shows it.

## Search providers

`web_search` asks the search providers one after another, in the order Settings → Tools → Search shows (the user can drag them and untick them). The first to answer with rows wins. A provider is one object you register:

```js
export function activate(annai) {
  return annai.register('search', {
    id: 'tavily', name: 'Tavily', kind: 'web',
    async ready() { return (await annai.secrets.get('key')) ? { ok: true } : { ok: false, why: 'needs a key' }; },
    async search(query, { fetch, signal, limit }) {
      const key = await annai.secrets.get('key');
      const res = await fetch('https://api.tavily.com/search', { method: 'POST', signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({ query, max_results: limit }) });
      if (!res.ok) throw Object.assign(new Error(`Tavily answered ${res.status}`), { status: res.status });
      const body = await annai.helpers.readAnswer(res, 'json', 'Tavily'); // never res.json(): a hostile answer can be huge
      return body.results.map((r) => ({ title: r.title, url: r.url, snippet: r.content }));
    },
  });
}
```

- **`id`** is the provider's name, one owner like a tool's (see "Names and conflicts"); the user's order and their ticks are kept by it.
- **`name`** and `why` are what Shiori is told when `web_search` passes a provider over, so write them in English; Settings → Tools shows them too. For the screen in the user's language, give `shown` beside either: the screen shows `shown`, and Shiori still gets `name` and `why`.
- **`ready()`** says whether the provider can run now: `{ ok: true }`, or `{ ok: false, why }` in plain words ("needs a key"), with `shown` if you translate it. A provider that isn't ready is passed over, and the screen shows `shown`, or `why` without it. Leave it out when nothing is needed. **Read your own key in it and in `search`:** `annai.secrets.get('key')` gives your plugin's secret, and no other plugin's. annai hands `search` no key.
- **`search(query, { fetch, signal, limit })`** returns rows: any list of `{ title, url, snippet }` (`description` and `content` are read as `snippet`). `fetch` is the traced fetch, with secrets blanked; `signal` ends when the user stops Shiori or the step's 25 seconds pass; `limit` is 8. Throw an `Error` in plain words for a failure. Put `status` (the HTTP status) on it, or `kind: 'cors'` for a request the browser couldn't make: a 429, a 402, a 5xx, a timeout and a failed request make the provider **rest**, a minute at first and up to 30 minutes after each failure in a row, in memory only; a 401 or other refusal doesn't, because it is the user's to fix.
- **An empty answer is no failure and no answer:** with no rows, the next provider is asked. "Nothing found" is said only when every provider that ran found nothing.
- **annai makes the rows,** so return whatever the service sends: tags and entities are taken out, whitespace folded, addresses must be http(s) and are cleaned of `utm_*`, `srsltid`, `msockid` and the like, one row stays per host and path, a long excerpt is cut to the sentences that share the most words with the query (400 characters), and at most 8 rows go to Shiori as TSV.
- **`kind`** is `web`. (`knowledge`, `free` and `always`, which put a provider last, among the keyless ones, or beyond the user's ticks, are annai's own web tools' alone: a plugin's provider is always listed as a keyed or self-hosted web one that the user can untick.)
- **The order** with nothing set is: keyed providers in the order installed, the free ones, the knowledge ones. Whatever the user drags is kept in `web.search`, and what they untick in `web.searchOff`. A provider installed after the user has reordered goes before the first free service in their list. Removing your plugin takes its id out of both lists.
- **Time:** `ready()` gets 3 seconds, a `search()` its step (25 seconds, or `limitMs` if less); annai stops waiting at the signal even if your code ignores it, and a whole search ends by 45 seconds, with the last 10 kept for the floor. `search` also gets `session`, one random id for the open conversation, kept in memory (annai's own services use it).
- **`annai.searchProviders()`** answers as of annai's last read of the settings, the same for every plugin: the read at the launch, any read since (any plugin's `searchProvidersAsync()` included), and what the user has changed in Settings since; without the switched-off ones. `await annai.searchProvidersAsync()` reads them now.

### A search provider plugin

Describe it in the manifest, so the install screen can say where searches and the key go before any code runs:

```json
{
  "id": "search-tavily", "name": "Tavily Search", "version": "0.1.0", "api": 1, "entry": "index.js", "category": "tools",
  "provides": { "search": ["tavily"] },
  "search": {
    "id": "tavily", "kind": "web", "origins": ["https://api.tavily.com"],
    "key": { "setting": "key", "url": "https://app.tavily.com", "note": "1,000 free credits a month, no card." }
  },
  "settings": { "type": "object", "properties": { "key": { "type": "string", "title": "Tavily API key", "writeOnly": true } } }
}
```

- **`search.id`** is the id you register. **`kind`**: `web`.
- **`search.origins`:** every origin (scheme and host) the searches and the key are sent to, as `https://host` with nothing after. The install screen says "Your search words and the key you give it are sent to …", an update that adds one asks again, and annai's credits list the host. **A provider for the user's own server** (SearXNG) has `"origins": []`, and the install screen says searches go only to the address the user gives it.
- **`search.key`** names the `writeOnly` setting that holds the key (`setting`), where to get one (`url`, https) and a line about the free tier (`note`). annai keeps the key as the secret `plugin:<id>:key` and draws a password field for it on your plugin's page.
- **Browser access is yours to check.** A web app can call a service only if it allows annai's address (CORS), including the request's headers: Tavily (`authorization`, `content-type`) and Serper (`x-api-key`) do; Brave, Kagi's REST API, You.com's and Exa's REST API don't, and a plugin for them fails with "Failed to fetch". A SearXNG instance sends no CORS header unless its operator adds one, and has JSON off unless `json` is under `search: formats:` in `settings.yml`; its plugin says so.
- The official ones are Tavily, Serper and SearXNG (`plugins-official/search-*`); read them as examples.

annai's own free search is not a plugin you can replace one by one: Exa, Parallel and Firecrawl (each through its MCP address, one request per search with no MCP session), and a floor of Wikivoyage, Wikipedia and Nominatim, are built into the web tools. Only the words searched go to them, with a random id for the conversation to Parallel, and the address of a page to Exa when it reads one.

## PDF pages

annai's own code has no PDF library. A plugin that draws a PDF's pages registers one function, and annai uses it in two places: a model that sees photos but reads no PDFs gets a PDF's pages as pictures (when no model here can read the PDF), and the screens draw a PDF's first page for its preview in any browser. annai's official one is PDF pages (`plugins-official/pdf-pages`, Mozilla's PDF.js).

```js
export function activate(annai) {
  return annai.register('pdf-pages', { id: 'pdfjs', pages });
}
```

- **`pages(bytes, { from, max, edge, signal })`** gets the PDF as a `Uint8Array`. `from` is the first page wanted, 1-based (1 when left out), `max` how many at most (annai asks for at most 10 for a model, 1 for a preview), and `edge` the longest side of each picture in pixels (1600 for a model, 1200 for a preview). Stop when `signal` aborts: drawing a PDF's pages for a model has 90 seconds.
- **It returns `{ count, pages: [{ type, bytes, width, height }], blank? }`:** `count` is the PDF's number of pages, and `pages` the ones drawn, in order, each a picture every browser decodes (annai's own uses JPEG) with its size in pixels. annai sends a model each picture as it sends a photo: as it is within the photo request limits (spec §4.8), else a smaller copy under them (256 KiB by default), so draw at the `edge` asked and leave the bytes to annai. A page with nothing drawn on it is left out of `pages` and named in `blank` (its page numbers); it counts toward `max`, and annai tells the model it was blank rather than sending it.
- **Leave the bytes whole.** The caller keeps using them (a stored file, a screen's Blob). Copy them before handing them to a library that transfers buffers to a worker; PDF.js does.
- **An `Error` in plain words is an answer,** not a failure of the plugin: "This PDF is locked with a password, so its pages can't be drawn." Shiori's model is told it. A crash (a `TypeError` and the like) counts against the plugin, as a tool's does, and three in a row switch it off (spec §5.5).
- **One is used:** the first running registration of the kind. Registrations are kept in rank order ("Names and conflicts"), so annai's official one comes first once the launch's starts have ended.
- The pages are drawn on the device, and go only to the models the user chose.

## MCP servers

annai's own MCP client (a built-in plugin) gives Shiori the tools of the MCP servers a user adds in Settings → Tools → MCP servers; a plugin doesn't need code for that. What annai needs from a server:

- **The Streamable HTTP transport** (MCP 2025-03-26 or later; annai asks for 2025-06-18): one JSON-RPC message per POST, answered as JSON or as an SSE stream. annai doesn't open the GET stream, and skips the server's own requests and notifications.
- **Browser access (CORS):** allow annai's address (or `*`), the methods POST, DELETE and OPTIONS, the headers `Content-Type`, `Accept`, `Authorization`, `Mcp-Session-Id`, `MCP-Protocol-Version` and any header the user adds, and list `Mcp-Session-Id` in `Access-Control-Expose-Headers`.
- **Auth:** a bearer token, or headers; annai keeps them in its secrets and never in a file, the log or the trace. A key in the address itself (a path segment or a query value that looks like one) is kept in secrets too, and the address is shown with it blanked; an address with a name and password before an `@` is refused. OAuth isn't there yet.
- **Tools** come as `mcp_<server>_<tool>` (letters, digits, `_` and `-`); the first 100 of a server are used. Text, images (PNG, JPEG, WebP, GIF up to 5 MB) and embedded text resources reach Shiori; `isError` is an error she sees.

## Remote trace (for developers)

annai's official plugin **Remote trace (for developers)** sends annai's trace to a server you run, so you can watch a phone's entries, requests and errors as they happen. Install it from Settings → Plugins → From annai's catalog. It sends nothing until you give it a server address (https, or http only for `localhost` or `127.0.0.1`, with no name or password in it) and the server's token, and turn Send on. The token is kept with your keys, never in a file. Off, reset, removed, or switched off by annai after repeated errors, it stops at once; Reset and Remove also take its settings, device id and token.

- **What it sends:** every entry the log records from the moment Send is on, in every scope, as an opened row of the Trace screen shows it: `{ scope, seq, ts, type, actor, data, refs }`. That is what you write, what Shiori says, her tool calls and results, model turns, web requests (their addresses as the trace keeps them) and errors.
  - It sends a batch 3 seconds after the first entry waiting, or at once when 100 wait.
  - The batch is a POST of `{ app, build, device, dropped, entries }` with `Authorization: Bearer <token>`. `app` is "annai" and its version, `build` annai's build stamp, `device` an id made at the first send and kept in the plugin's settings (its page shows it as Device id, which you may change to a name of your own, so two phones are easy to tell apart), and `dropped` how many entries it dropped since the last batch the server took.
  - Its own requests are in annai's trace, as any plugin's are.
- **What it does send that you may not expect:** the names of this phone's audio devices. Each `voice.route` entry (which audio annai decided is in use: the speaker, headphones, the car) carries the microphone in use and every audio device's name, such as "AirPods Pro" or a car's, and goes to your server like any other entry. They are kept in this device's own scope, which no backup holds, but Remote trace sends them.
- **What it never sends:**
  - **The keys annai keeps, and its token.** Every entry first goes through `annai.secrets.blank`, annai's own blanking, as annai's cards do: every key annai keeps, and the credentials with a known shape (a Bearer value of 8 or more characters holding a digit, or a JWT; a Basic user:password value; an AWS signature header, or a signed address's signature, credential and token; the name and password written in an address in its plain form, `https://name:password@`, and its `name@` alone when it is letters, digits and `_ . ~ - %`; the limits are in [limitations](limitations.md), "An address's name and password are blanked only in their plain written form"). A key annai doesn't keep, such as one you type into a message or onto the screen and never save, is not promised to be blanked.
  - **Stored content:** texts over 2,000 characters (such as model replies and their reasoning), photos and other bytes. Only their names and hashes go.
  - **Location points,** unless you turn on Send location points. Other entries can still name a place, as the Trace shows them: a weather request's address, a tool's input. Detailed trace's screen text can name a place too, if the screen shows it (see below).
  - **Entries from before Send was on, or after it went off.**
  - **Entries a plugin caused** (its own requests and model calls, its `plugin.error`), because no plugin's hooks get those (see "Following the log").
- **Offline, or refused:**
  - It keeps the newest 2,000 entries, and at most 4 MiB of them, and counts the ones it drops.
  - It tries again after 3 seconds, then twice as long each time, up to once a minute. While the browser says it is offline it doesn't try, and it tries at once when it is back online.
  - A server that keeps refusing (any answer that isn't 2xx) gives one card, not one per batch.
  - A server that answers 413 or 400 gets half the batch next, and an entry it still refuses on its own is dropped and counted, so one entry can't hold up the rest.
  - Without a token, or with one a request can't carry (spaces, letters beyond ASCII), it says so on one card and keeps what waits; the token is read at every try, so saving it is enough.
- **The dock** shows a "Trace" chip while it is sending; tapping it opens the plugin's page.

**Detailed trace** is a heavier switch on the same page, off by default, for tuning the music check from real car audio and going straight to a moment that looked wrong. **Recordings include passengers and whatever is playing.** They go only to the server address above. It needs that address and Send on: without them it goes back off and says so, and it never starts by itself later. It turns itself off 24 hours after it was turned on, across reloads, with a card. Off, however it goes off, it stops at once and drops what waits, screen text and flags too. It goes off as well when you save a different server address, even one saved while the plugin was off, so no recording or screen text meant for the old one reaches the new one. Ordinary trace entries already waiting aren't Detailed trace's: they go to the new address like the ones after them. While it is on:

- **Recordings.** Each turn the microphone heard, live or recorded, goes as a clip in annai's smallest format, words or none. So do samples of sound the level check kept out: the next 3 seconds outside a turn, at most one a minute. Phone dictation is the browser's own, so annai has no recording of it. "Keep voice clips" is a separate setting: Detailed trace stores nothing in the conversation or in backups.
  - A clip is a POST of its bytes to `<server address>/clips?device=…&id=…&format=…`, with the same token. Each has a `trace.clip` entry in the batches: `{ id, kind, format, bytes, ms, flag? }`, where `kind` is `turn` or `kept`. A turn's `id` is its `heard` entry's `data.id`.
  - Clips wait in the page's memory, at most 16 MiB, and go one at a time. Past the cap the oldest goes, with a `trace.clip.dropped` entry. A reload loses what waits, as it does for entries. A failure waits as a batch's does, up to a minute; a 400 or 413 drops that clip, with the same entry.
- **What's on screen.** A `trace.screen` entry `{ route, text, cut?, flag? }` at each screen change and when you tap Flag: the visible text, with landmarks as `[main]` or `[nav: name]`, at most 16,000 characters. No pixels. Nothing from a field goes: no input, select, textarea or contenteditable is read. What is folded away isn't copied: a closed row's body (a `<details>`; its summary is) and text scrolled off the screen. Text hidden inside a box with a scroll of its own is copied, even where that box has not scrolled it into view. On the Trace screen the text isn't copied, only the fact that you were on it, and its rows never are, so their JSON (requests, places, this plugin's own `net.request`) stays out, including while the screen you are leaving is still drawn. The copy goes through `annai.secrets.blank` before it is even logged on the phone, which blanks the keys annai keeps; a line that looks like a key by its start (`sk-ant-`, `AIza`, `ghp_`) is left out as well, and other keys on a screen aren't promised to be.
- **Flag.** A "Flag" chip in the dock. A tap writes `trace.flag` `{ at, route, lastClip }`, next to the `trace.screen` copy it takes, and shows "Flagged". Clips that arrive in the next 30 seconds carry `flag: <at>` in their `trace.clip` entries. Nothing is kept from before the tap beyond the last clip's name: there is no ring buffer.

These entries are in this device's own scope, so they are in the Trace (type `trace.flag` in its filter) and in no backup.

An iPhone can't give a web page a screenshot without asking: that's why this is text. As of 2026-11-05 caniuse and MDN's compatibility data list `getDisplayMedia` on iOS Safari from 27.0, which WebKit's Safari 27.0 post doesn't mention (its last third wasn't read), and it hasn't been tried on a phone here. Even where it works, it asks the user to pick what to share, so it can't take a picture on a tap by itself.

**The sink.** `scripts/trace-sink.mjs` is a small receiving server with no dependencies:

```bash
node scripts/trace-sink.mjs --port <p> (--token-file <path> | --token <t>) --out <file.jsonl> [--origin <allowed origin>]...
```

- **The token** must be at least 16 characters; `openssl rand -hex 16` makes one. Give it in a file (`--token-file`, which keeps it out of your shell's history and the process list) or in `TRACE_SINK_TOKEN`; `--token` works too.
- **What it takes:** batches with that token, from `https://annai.guide` and each `--origin` you add (more than one is fine), at most 1 MiB each. It listens on 127.0.0.1 only. Ports 8765, 8790–8792, 8796, 8797 and 18010–18014 are annai's own, so it refuses them.
- **What it writes:** each entry, appended to the file (0600, readable by its user only, as it holds the screen text) as one JSON line `{ received, device, build, ...entry }`, and one line `{ received, device, build, dropped }` when a batch says entries were dropped. Watch it with `tail -f trace.jsonl`, or pick from it with `jq`, such as `jq -c 'select(.type == "error")' trace.jsonl`. A disk that fills up while it writes can leave a line cut short, a torn line: the sink answers 500, so the plugin sends that batch again, and the sink starts its next write on a new line, so the torn one stays alone. `jq -cR 'fromjson? // empty' trace.jsonl` reads the file past it.
- **Recordings:** a POST to any path ending `/clips`, with the same token and origins, at most 8 MiB, goes to `clips/<device>/<id>.<format>` in a folder beside the file, readable only by the sink's user. It writes no line itself: the plugin's `trace.clip` entry does. An `id` is letters, digits, `-` and `_`, and a `format` lowercase letters and digits; anything else gets 400, so no name can leave the folder. In a device's folder name, any other character becomes `_`. A clip is written whole or not at all. A full disk, or one that would be left with less than 2 GiB free by the clip, answers 507 and leaves nothing behind, and the phone tries again; batches still go, so the log keeps room. Nothing rotates these files: delete them when you're done.
- **Reading a clip.** Find it from its entry, then decode it:

  ```bash
  jq -c 'select(.type == "trace.flag") | {at: .data.at, route: .data.route, lastClip: .data.lastClip}' trace.jsonl   # the flags
  jq -r --argjson at <at> 'select(.type == "trace.clip" and .data.flag == $at) | "clips/\(.device)/\(.data.id).\(.data.format)"' trace.jsonl   # the clips after one
  jq -r 'select(.type == "trace.clip" and .data.kind == "kept") | "clips/\(.device)/\(.data.id).\(.data.format)"' trace.jsonl   # the level check's samples
  ffmpeg -i clips/<device>/<id>.ogg -ar 16000 -ac 1 clip.wav   # any format, as 16 kHz mono
  ffmpeg -i clip.wav -af volumedetect -f null -                # its peak and mean level
  jq -r 'select(.type == "trace.screen" and .data.flag == <at>) | .data.text' trace.jsonl   # what was on screen
  ```

  A device's raw name is in `device`; if it has characters other than letters, digits, `-` and `_`, use the folder name the sink made from it. Under the systemd service, these are in `/var/lib/private/annai-trace`. They hold real voices, so handle them as you would the person's own files.
- **From a phone:** the phone needs https. On a tailnet, `tailscale serve` gives that:

  ```bash
  (umask 077; openssl rand -hex 16 > trace-token)
  node scripts/trace-sink.mjs --port 8798 --token-file trace-token --out trace.jsonl
  tailscale serve --bg --https=8443 http://127.0.0.1:8798
  cat trace-token   # to type into annai on the phone
  ```

  Then, in annai on the phone, set the server address to `https://<this machine's name on your tailnet>:8443/`, give the same token, and turn Send on. `tailscale serve --https=8443 off` stops the https side.

**A server of your own** needs to:

- take the POST;
- answer 2xx;
- allow annai's origin for CORS, with the `Authorization` and `Content-Type` headers, on its error answers too, so the plugin can tell a refused token from a server it can't reach.

## Translations

annai's screens speak the user's language (English, Japanese, Chinese (Simplified) and Chinese (Traditional) now; see [translating](translating.md)). A plugin
can speak it too: its description, its settings form, its provider's notes, and the words its code shows.

### What a plugin ships

The manifest names the language its own words are written in (`language`, English when absent) and the translations it has
(`l10n`). Each is a file of the package, `l10n/<tag>.json`:

```json
{ "id": "acme-tides", "name": "Acme Tides", "language": "en", "l10n": ["ja", "zh-Hans"], "description": "Tide tables for the coast you are on." }
```

```json
{
  "manifest": {
    "description": "今いる海岸の潮汐表。",
    "keywords": ["潮汐"],
    "settings.properties.station.title": "観測地点",
    "settings.properties.depth.oneOf.0.title": "基本"
  },
  "messages": {
    "13pcmq4": "{0}に干潮。",
    "1tto9rq": { "other": "潮 #回" }
  }
}
```

- **`manifest`** gives the fields the screens show, by their path in your manifest: `description`; `keywords` (added to the
  English ones, so a search in the user's language finds you); a provider's `provider.note`, and each ability's `name`, `note` and
  `noWindowNote` (`provider.abilities.chat.note`); a provider tool's `name`, `label` and `note` (`provider.abilities.chat.models.0.providerTools.0.label`; the `name` is
  Settings → Tools', and models are told the English one; `shows` is not translated); `search.key.note`; a setting's `title` and `description`, and the `title` of each of its
  choices (`settings.properties.depth.oneOf.0.title`); and `featured`. **A translated `name` is never shown:** the install screen names
  the plugin the user trusts the same way in every language. annai shows only its own plugins' translated names ("Custom provider").
- **`messages`** are your code's words, by key: the FNV-1a hash (32 bits) of the English as you write it in the code, in base 36,
  `{0}`, `{1}` … in place of its values. A plural's key is the hash of its two forms joined by `\0` (`"# tide\0# tides"`), and its
  translation an object of the language's plural categories (Japanese and Chinese have only `other`; English `one` and `other`).
  `npm run strings` in annai's repository makes the keys for its official plugins; read `key()` in `src/core/l10n.js` to make your own.
- **Choices with words:** a setting's `enum` shows its values as they are. To show words, use JSON Schema's own
  `oneOf: [{ "const": "basic", "title": "Basic" }, { "const": "advanced", "title": "Advanced" }]`; its titles can be translated.
- A plugin written in another language sets `language` (`"ja"`), and may list `en` among its translations.
- **annai's own plugins** ship no translations in their packages, and list no `l10n`. Their words in each language, the same
  `{ manifest, messages }`, are files beside annai's catalog, `catalog/l10n/<tag>/<id>.json`, whose SHA-256s
  `catalog/l10n/<tag>.json` lists (`translations`). A phone fetches only its screens' language, for the official plugins it has:
  at install and at update, when the screens' language changes, and at each check for updates when a hash changed. Each file is
  checked against its hash and kept with the plugin (at `l10n/<tag>.json`, where yours are), so the words work offline, and
  checked field by field: one file serves every version, and a phone may run an older annai, so a field the installed version
  hasn't, one that annai doesn't translate, or one past its limit is skipped alone, and shows its English. A changed
  translation is not an update: no new version, no restart. A plugin with an update waiting keeps the words it has until it
  updates. The language the next start opens in is kept too (a change waiting for a restart). A translation that can't be had yet shows the plugin's
  English, marked `lang="en"`, and is tried again at the next check; it never holds up an install, an update or a start.
  annai's check that an official plugin is its own counts only its package's files, never these.

### What annai checks

At install, and again at use. **A translation that fails a check is left out**, never a reason to refuse your plugin: it installs, its
words show as written in that language, and the install screen says why in one line. Only a `language` that is no language tag, or
more than 50 in `l10n`, refuses the manifest. Tags match in any case (`zh-hans`, `ja-jp`, `EN`); a file is read by its tag as you
wrote it. A translation is used when:

- its tag is a language tag, listed once;
- its file is there (an install from an address fetches it, and leaves it out when the host doesn't have it), JSON, at most 256 KiB,
  an object with only `manifest` and `messages`;
- every `manifest` key is a field a translation may give that your manifest has, within that field's own limit (500 characters for a
  description, 1,000 for a note, 200 for a title, 40 for a keyword, up to 20 more keywords);
- every message is text, or the language's plural forms, each at most 2,000 characters. An empty text is no translation: your own
  words show there.

At use, a translation whose placeholders aren't its English's is skipped, and the English shows. A translation is text: it reaches
the page as text, never as HTML. The install screen's warnings (full access, whose keys it could read, where searches and keys go) are
annai's own words, never yours, in every language.

### `annai.l10n`

A plugin that reads it says `"api": 2` in its manifest: an annai from before `annai.l10n` then refuses it, naming the API, instead of running it without its words.

| | |
|---|---|
| `annai.l10n.lang`, `.dir` | the screens' language tag (`ja`) and direction (`ltr`) |
| `` annai.l10n.t`Low tide at ${time}.` `` | your words in the screens' language: your translation for it, else your own words |
| `` annai.l10n.tc('verb')`Open` `` | the same, for English that means two things (the context is part of the key) |
| `annai.l10n.plural(n, '# tide', '# tides', ...values)` | a count: `#` is `n`, formatted for the language |
| `` annai.l10n.both`GitHub refused the token.` `` | `{ message, shown }`: the English, and the screens' words |
| `annai.l10n.format.num(n, options?)` | a number as the language writes it (`Intl.NumberFormat` options: `{ style: 'percent' }`) |
| `annai.l10n.format.size(bytes)` | a size by 1024s: "512 bytes", "2.0 kB", "12 MB" |
| `annai.l10n.format.list(items, kind?)` | a list: `'and'` (the default), `'or'`, or `'plain'` (commas alone) |
| `annai.l10n.format.sentences(...parts)` | sentences side by side, as the language writes them (no space in Chinese and Japanese, except that a Latin end such as "in 20s." keeps its space before a Latin start such as "Haiku"), the empty left out; every part but the last is ended as a sentence where it has no stop of its own (a full stop, 。 in Chinese and Japanese; a colon left at its end is dropped for it, so a part "Steps:" before another reads "Steps."), so an error's own words never run into the next sentence |

The formats are in the screens' language with the phone's region. More can come on request.

**`both`'s values are the same in both parts:** a value is put into the English and the screens' words as you give it. Pass data
(a name, an address, a number) or a value formatted for English when the English part matters, such as a size kept in a hold.


**Three kinds of words.** Words the user reads on a screen go through `annai.l10n`. Words a model reads stay English: a tool's
description, its results and errors, a search provider's `name` and `why`. Words a developer reads stay English too: your manifest's
checks, a protocol's raw errors.

**Plain fields are English; `shown` holds the screen's words.** What annai keeps (a backup place's refusal, in its hold and the log)
or a model reads takes the English, and the screen shows `shown` beside it. A plugin that forgets `shown` shows English on screen,
never a translation to a model:

```js
const { both } = annai.l10n;
const refuse = (kind, w, extra = {}) => new TargetError(kind, w.message, { ...extra, shown: w.shown });
throw refuse('auth', both`GitHub didn't accept the access token. Make a new one, paste it here, and save.`);

return { ok: false, why: message, shown };  // a search provider's ready(), from const { message, shown } = both`needs a key`
```

A hold keeps your words with their language, and shows them only on screens in that language: a backup taken to a device in another
shows your English.

**Where annai shows your words** (your description, notes, settings, cards, toasts, pages and the drawings in its slots), the
element carries your words' language when it isn't the screens', so a screen reader reads them right: an untranslated plugin's
English is marked `lang="en"`.

**Make whole sentences.** Write each message as one sentence or more, with its values as `${…}`; never glue fragments, never change a
word's case in code, and join sentences with `annai.l10n.format.sentences(a, b)`, as Chinese and Japanese join them without a space
(except between a Latin end and a Latin start, which keeps its space).
A language change restarts annai, so words made in `activate` are right.

## Rules

- **Keep content as files.** annai stores each piece of content once and points files and log entries at it. Removing *any* trip deletes every stored piece that no file and no log entry points at, wherever it came from (spec §4.9).
  - Content a plugin writes with `annai.files` is always safe.
  - Content put into storage any other way, for example through the database directly, disappears the next time someone removes a trip.
  - Content a plugin keeps in a log entry goes through `annai.events.append(scope, type, data, { texts, blobs })`, which stores it and names it in the entry's refs.
- **Name only content that scope has.** Content is stored once for every trip, so a hash alone would reach another trip's. A log entry, a tool's photo or a request copy named by its hash alone must be content the scope already has (a file of it, of `/me/` beside a trip, or something its log names), or it reads as not stored (spec §4.1). For a plugin with code this is a rule of consistency, not a wall: it runs with annai's full access, and `annai.files` holds annai's store, so it could read anything. The rule keeps annai's own records, exports and removals right.
- **Use only what `annai` gives you.** Anything else annai has is internal and changes without notice.
- **Never put API keys or other secrets in files or log entries.** Files and logs end up in exports and backups.

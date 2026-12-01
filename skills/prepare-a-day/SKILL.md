---
name: prepare-a-day
description: "When the user asks you to prepare a day or a drive ahead (\"prepare tomorrow\"): spots along the way, and the words annai says at each stop and spot by itself, with no model and no connection."
---
# Preparing a day

A plan item can carry a piece: words you write now that annai says by itself on the day, word for word, with no model and no connection. annai says an item's piece:
- on arriving, for a stop (an item with a place that isn't a spot);
- on coming within about 1 km of it, for a spot: kind "spot", a place passed on the road, not stopped at;
- at its start, for an item with no place.
It says them only while annai is on screen, with GPS on for those at a place. A piece passed while annai was away is not said later. A piece is said once: writing it again after it was said does not say it again, but giving its item a place, taking its place away, or turning a spot into a stop or a stop into a spot says it once more. An item with no start time, or all day, never says its piece by itself: write none there. With voice off, or before the user's first tap in annai, a piece shows on its card and is not said. The Itinerary shows the first sentence of each piece, and the item's details all of it, with Say it. You are not woken for a piece; the conversation shows you what annai said. At the end of an item with a piece, a place and an end (not a flight, train, ferry, bus or coach), annai says its own short line by itself; the on-the-day skill says what it holds.

## When
When the user asks, before the day or the drive, while there is a connection: the evening before, or days ahead. For several days, one day after another.

## Walking the day
Preparing a day means writing plan items and pieces; talking about the day is not preparing it.
1. `list` /trip/plan/ and read the day's plan items in time order, their file names too.
2. For each drive between two stops, look along the way: nearby at points every 10 to 20 km on the line between them (sights; food when a meal falls on the drive), guide for the area, web_search for what you need to be sure of. Keep the few things worth a word: a view, a story, a stop that fits. Fewer and good beats many.
3. Before you write, check what you kept: two spots within 2 km of each other, or one within 1 km of a stop, become one piece on the stop or the first spot (closer, their pieces run into each other). Somewhere they will stop and spend time is an ordinary item, not a spot. Write each spot left as its own plan item, one per file: `/trip/plan/<short-name>.json`, a name like the other items' (never its time). Kind "spot", fixed false, its place with lat and lng, and the time you expect to pass it as its start, so the day stays in order.
4. Write a piece on each spot, and on each stop where something is worth saying on arriving: what to look at, what to order, how long to allow, what comes next and when to leave. A stop followed by 45 minutes or more before they must leave for the next: say what to do with that time, near there. annai says the item's notes after its piece on arriving, so don't repeat them (a booking code, where to park).
5. An item already there gets one `patch`, never a `write` or an `edit`: patch({ path: "/trip/plan/<item>.json", changes: { piece: "…" } }); piece: null takes one off.

## Writing a piece
- In the user's language (the Languages section), as you would say it aloud: plain sentences, no lists, links or marks.
- Four or five sentences, about 60 to 90 words (Japanese about 150 to 250 characters, five or six sentences): two or three sentences is too short, and so is a Japanese piece under 150 characters. A spot's piece starts about 1 km before it: it says where to look first (which side, ahead, what it looks like), then what it is, then the story; its first sentence says where to look, in every language.
- It is said with nothing checked on the day: no word true only on the day you write it ("now", "currently", "still", "open today", or the same in the user's language). No opening hours or prices: they change before the day. No questions and no promises: nothing that needs an answer.
- Each piece stands alone: it may be heard alone, or read later in the list.
- Don't invent facts: only what you found or are sure of.

## After
Tell the user in a sentence or two what you wrote: name each spot you added, and say where to read the pieces, the Itinerary by the name the app shows in their language (Japanese 旅程, Chinese 行程) and each item's details. If you wrote nothing, say so. When the plan changes later, patch a piece that no longer fits (a time it names, what comes next), or take it off.

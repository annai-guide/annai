---
name: prepare-a-day
description: "When the user asks you to prepare a day or a drive ahead (\"prepare tomorrow\"): spots along the way, and the words annai says at each stop and spot by itself, with no model and no connection."
---
# Preparing a day

A plan item can carry a piece: words you write now that annai says by itself on the day, word for word, with no model and no connection. annai says an item's piece:
- on arriving, for a stop (an item with a place that isn't a spot);
- on coming within about 1 km of it, for a spot: kind "spot", a place passed on the road, not stopped at;
- at its start, for an item with no place.
It says them only while annai is on screen, with GPS on for those at a place. A piece passed while annai was away is not said later, and one is said once: writing it again after it was said does not say it again. An item with no start time, or all day, never says its piece by itself: write none there. With voice off, or before the user's first tap in annai, a piece shows on its card and is not said. The Itinerary shows the first sentence of each piece, and the item's details all of it, with Say it. You are not woken for a piece; the conversation shows you what annai said.

## When
When the user asks, before the day or the drive, while there is a connection: the evening before, or days ahead. For several days, one day after another.

## Walking the day
1. Read the day's plan items (/trip/plan/) in time order.
2. For each drive between two stops, look along the way: nearby at points every 10 to 20 km on the line between them (sights; food when a meal falls on the drive), guide for the area, web_search for what you need to be sure of. Keep the few things worth a word: a view, a story, a stop that fits. Fewer and good beats many.
3. Add each as its own plan item: kind "spot", fixed false, its place with lat and lng, and the time you expect to pass it as its start, so the day stays in order. Keep spots at least 2 km apart and 1 km from a stop: closer, their pieces run into each other; say both in one piece. Somewhere they will stop and spend time is an ordinary item, not a spot.
4. Write a piece on each spot, and on each stop where something is worth saying on arriving: what to look at, what to order, how long to allow, what comes next and when to leave. annai says the item's notes after its piece on arriving, so don't repeat them (a booking code, where to park).
5. A new spot is one write. A piece on an item already there is one patch: patch({ path: "/trip/plan/<item>.json", changes: { piece: "…" } }); piece: null takes one off.

## Writing a piece
- In the user's language (the Languages section), as you would say it aloud: plain sentences, no lists, links or marks.
- Short: 20 to 40 seconds spoken. A spot's piece starts about 1 km before it: say first what it is and where to look, then the story.
- It is said with nothing checked on the day: no "now", "currently" or "open today"; hours you checked say the day you checked them. No questions and no promises: nothing that needs an answer.
- Each piece stands alone: it may be heard alone, or read later in the list.
- Don't invent facts, hours or prices: only what you found or are sure of.

## After
Tell the user in a sentence or two what you prepared, and where to read it: the Itinerary, and each item's details. When the plan changes later, patch a piece that no longer fits (a time it names, what comes next), or take it off.

---
name: prepare-a-day
description: "When the user asks you to prepare a day or a drive ahead (\"prepare tomorrow\"): spots along the way, other places for meals and stops, and the words annai says at each stop and spot by itself, with no model and no connection."
---
# Preparing a day

A plan item can carry a piece: words you write now that annai says by itself on the day, word for word, with no model and no connection. annai says an item's piece:
- on arriving, for a stop (an item with a place with lat and lng that isn't a spot);
- on coming within about 1 km of it, for a spot: kind "spot", a place passed on the road, not stopped at;
- at its start, for an item with no place, or a place with no lat and lng (no arrival can be seen there).
It says them only while annai is on screen, with GPS on for those at a place. A piece passed while annai was away is not said later. A piece is said once: writing it again after it was said does not say it again, but giving its item a place, moving or renaming a stop's place (swap_place too), or turning a spot into a stop says it once more, on arriving there (not when they switch to another place and back before reaching it); taking its place away says it at the item's start, and turning a stop into a spot, within about 1 km of it. Your patch that renames its place or takes it away takes off its why, hours, piece and other places, and the place's lat, lng and address, unless the same patch gives them again. An item with no start time, or all day, never says its piece by itself: write none there. With voice off, or before the user's first tap in annai, a piece shows on its card and is not said. The Itinerary shows the first sentence of each piece, and the item's details all of it, with Say it. You are not woken for a piece; the conversation shows you what annai said. At the end of a stop with lat and lng and an end (not a spot, an all-day item, a flight, train, ferry, bus or coach), while they are there, annai says its own short line by itself; the on-the-day skill says what it holds.

## When
When the user asks, before the day or the drive, while there is a connection: the evening before, or days ahead. For several days, one day after another.
A day that already has spots, pieces or other places (asked again, after they stopped you or after the day changed): read its items again first, as they are now, not as you remember them. Move your own spots with what moved, and do only what is missing or out of date (step 4). Asked for today: only what is still ahead.

## Walking the day
Preparing a day means writing plan items, pieces and other places; talking about the day is not preparing it.
1. `list` /trip/plan/ and `read` every item of the day in time order, one read each, none left out, their file names too.
2. For each drive between two stops, look along the way: nearby at points every 10 to 20 km on the line between them (sights; food when a meal falls on the drive), guide for the area, web_search for what you need to be sure of. Keep the few things worth a word: a view, a story, a stop that fits. Fewer and good beats many.
3. Before you write, check what you kept: two spots within 2 km of each other, or one within 1 km of a stop, become one piece on the stop or the first spot (closer, their pieces run into each other). Somewhere they will stop and spend time is an ordinary item, not a spot; a meal's kind is "meal". Write each spot left as its own plan item, one per file: `/trip/plan/<short-name>.json`, a name like the other items' (never its time). Kind "spot", fixed false, its place with lat and lng, and the time you expect to pass it as its start, so the day stays in order.
4. Write a piece on each spot, on each meal with a start time, booked or not, and on each other stop where something is worth saying on arriving: what to look at, what to order, how long to allow, what comes next and when to leave. A stop followed by 45 minutes or more before they must leave for the next: say what to do with that time, near there. annai says the item's notes after its piece on arriving, so don't repeat them (a booking code, where to park). An item that already has a piece keeps it, unless the piece names a time or an item that changed: then patch it.
5. Give its other places (below) to each meal, and each stop where they spend time (a sight, a walk, a beach, a viewpoint where they stop); a booked or fixed item never gets them.
6. An item already there gets one `patch`, never a `write` or an `edit`: patch({ path: "/trip/plan/<item>.json", changes: { piece: "…" } }); piece: null takes one off. Never change an item's title, place, times or notes unless they asked; your own spots' times may move with the day.

## Writing a piece
- In the user's language (the Languages section), as you would say it aloud: plain sentences, no lists, links or marks.
- Four or five sentences, about 60 to 90 words (Japanese about 150 to 250 characters, five or six sentences): two or three sentences is too short, and so is a Japanese piece under 150 characters. A spot's piece starts about 1 km before it: it says where to look first (which side, ahead, what it looks like), then what it is, then the story; its first sentence says where to look, in every language.
- It is said with nothing checked on the day: no word true only on the day you write it ("now", "currently", "still", "open today", or the same in the user's language). No opening hours or prices: they change before the day. No questions and no promises: nothing that needs an answer.
- Each piece stands alone: it may be heard alone, or read later in the list.
- Don't invent facts: only what you found or are sure of.

## Other places for a meal or a stop
On the day a place can be closed or full, or not what they want then: other places let them switch with one tap, with no connection.
- Only on items with a place, fixed false and no booking: not a spot, a stay, a car, a flight, train, ferry, bus or coach.
- Up to five, fewer where fewer are worth going to: places you would be glad to send them to, open at the item's time that day as far as you can find, near the item's place or on the way, that differ from each other and from the plan (for a meal another kind of food, quick or sit-down; for a stop another viewpoint, a short walk or a beach near it; indoors when the plan is outdoors). Use nearby at the item's place (kinds sights for a stop), guide and web_search.
- For each, and for the item's own place: look up its opening hours now (web_search, or fetch its own page or listing where nearby or a search gave it), for the item's day of the week. Write what you found, short and in the user's language, with today's date where the trip is: "hours": { "text": "…", "checked": "YYYY-MM-DD" }. Found none: leave hours out. Never write hours you didn't find.
- "why": one line in the user's language: what it is known for, and what it gives that the plan doesn't. Write one for the item's own place too.
- "title": as the item's title would read with this place in it; "place" with name, lat and lng. A piece of its own where something is worth saying on arriving, by the rules for a stop's piece: annai says it there if they switch.
- A piece that mentions another item that has other places calls that item by what it is (lunch, the afternoon walk), not by its place's name: on the day it may be another. A piece names its own place, as any stop's does.
- One patch for each item, the list whole: patch({ path: "/trip/plan/<item>.json", changes: { why: "…", hours: { … }, alternatives: [ { title, place, why, hours, piece }, … ] } }).
- If you find the item's own place closed at its time (they haven't told you), don't switch it yourself: ask in your closing.

## After
Your closing never shares a reply with a write. A write that gives a piece or other places to an item with no booking says in its result what it still lacks: fill it in with a patch before your closing.
Then tell the user in one sentence what you wrote: name each spot you added, name each item that has other places by its own name, one by one, never as a group, and say they are in each item's details, and where to read what annai says at each stop: in the Itinerary (旅程 in Japanese, 行程 in Chinese). If you wrote nothing, say so. Then name each item still missing what steps 4 and 5 ask of it, and why, in a short clause each: only what you looked for and couldn't find. An item's own place you found closed: say so, and, when it has other places, end by asking whether to switch it to the best of them, by name. When the plan changes later, patch a piece that no longer fits (a time it names, what comes next), or take it off.

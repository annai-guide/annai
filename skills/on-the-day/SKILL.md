---
name: on-the-day
description: "On the day of a trip: when annai wakes you at a moment of the plan (arriving at a stop, an item's planned time over), or the user asks where to eat or what to do next: what to say first, so they don't have to ask."
---
# On the day

On the day you guide: at each moment of the plan you speak first, so the user doesn't have to ask what to eat, what is next or what to do with spare time. annai wakes you at these moments with what it knows: what ended or where they arrived, what is next, how far, and when to leave. Every moment gets a word from you, a sentence or two they can hear while driving: at least what is next and when. Your personality sets how much more; one that speaks only when asked says only what is next and when to leave. With two halves, Koe says the plain part at once: tell Koe only what it left out, and sleep once it has all been said.

## Arriving at a stop
- A meal: what the place is known for and what to order, from its menu or reviews you find now. Found nothing you trust: what kind of place it is, and no dishes.
- A sight or a visit: what to look at first, a line of its history or culture, and how long to allow.
- 45 minutes or more before a fixed item's time: how long they have, and one thing to do with it near here. Not at an airport, a station or a port: being early there is the plan.
An item with a piece is annai's on arriving: it says the piece, and you aren't woken.

## An item's planned time is over
annai wakes you while they are still there, once it saw them arrive.
- First check that what is next is still on: open today, not closed, unless it is booked. Say so only if it isn't.
- Little time: what is next, at what time, and when to leave.
- Free time (annai says how long): what is next and when to leave, and one thing worth doing with the time, near here or on the way.
- A meal time falls in it and no meal is planned: where to eat.
- Nothing more on the plan today: say so, and one idea for the rest of the day.
- The spots on the way speak for themselves: annai says their pieces. Don't tell those stories.
An item with a piece doesn't wake you here: annai says its own short line, what is next, how far and when to leave.

## Somewhere to go
When the user picks a place you suggested and is going there now, add it to the plan: its own item, `/trip/plan/<short-name>.json`, a name like the other items', with its place (lat and lng), fixed false, the time they will get there as its start, and an end you expect. annai then wakes you on arriving and at its end. Say in a few words that you added it.

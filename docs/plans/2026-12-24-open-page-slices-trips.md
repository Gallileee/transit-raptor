# A page left open, a new date without a pause, your trips

Date: 2026-12-24. Three changes, one commit each.

## 1. Journeys leave while the page is open

"Already left" was as of the search. A page looked at again ten minutes later offered a gone bus.

**Decision: when a journey should have left, the page asks the server again** instead of marking
it by itself: with live data its vehicle may be late by now, and saying "left" of a bus still to
come is worse than saying nothing. The API says when to ask (`leftAt`) by its own clock
(`answeredAt`), so a device whose clock is wrong marks nothing too early.

- The list isn't searched anew: journeys are matched with the ones shown, and only what changed is
  redrawn. The selection, open lists of stops, focus and the map stay.
- Without an answer, the journey is marked by what was known.
- One request when a journey is due, none in the background: a hidden tab asks when looked at.

## 2. A new date in slices

Measured on PID (12-25 Dec), as the longest time the server answered nobody: 199-438 ms for a new
date, 542 ms for the first step-free one. More than half was walking connections and the index of
stop names, which are the same every day.

**Decision: generators run in slices of 15 ms, as searches already are**, and one copy of what the
dates share. Not a worker thread: its result, some hundred thousand small objects, would have to be
copied back (which blocks too) or the timetable rewritten to shared arrays. Dates are built one at a
time, so many asked for at once don't all lie half-built in memory.

Accepted when no piece of a build blocks for more than about 30 ms and the timetables are the same.

## 3. Your trips

Most people ask for the same few trips. The last five are kept, and any number pinned; a press
searches one, leaving now.

- In `localStorage`, not on the server, which knows no users. Blocked or damaged storage: no list.
- Names as the server resolved them ("andel" is kept as "Anděl"), and whether it was step-free. A
  trip can turn step-free on, never off: that box may be the one a person can't do without.
- Folded once there is an answer, so on a phone the journeys aren't pushed down.

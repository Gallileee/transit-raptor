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
- Without an answer within 15 s, the journey is marked by what was known. A new search drops the question.
- Time is counted by the clock nobody can set, as the device's may be put back.
- One request when a journey is due, none in the background: a hidden tab asks when looked at.

## 2. A new date in slices

Measured on PID (12-25 Dec), as the longest time the server answered nobody: 199-438 ms for a new
date, 542 ms for the first step-free one. More than half was walking connections and the index of
stop names, which are the same every day.

**Decision: generators run in slices of 15 ms, as searches already are**, and one copy of what the
dates share. Not a worker thread: its result, some hundred thousand small objects, would have to be
copied back (which blocks too) or the timetable rewritten to shared arrays. Dates are built one at a
time.

**At most four dates in use at once** (added after independent testing: 150 step-free searches over 14
dates ran the server out of memory). A request holds its dates until it is answered; built in
slices, all of them were held at once, evicted from the cache and built again. Now a request is let
in when its dates (the neighbours too, for earlier and later) fit (`admission.ts`), a date in use
isn't evicted, and beyond 100 waiting the answer is 503.

Accepted when no piece of a build blocks for more than about 30 ms and the timetables are the same.

## 3. Your trips

Most people ask for the same few trips. The last five are kept, and any number pinned; a press
searches one, leaving now.

- In `localStorage`, not on the server, which knows no users. Blocked or damaged storage: no list.
- Names as the server resolved them ("andel" is kept as "Anděl"), and whether it was step-free. A
  trip can turn step-free on, never off: that box may be the one a person can't do without.
- Folded once there is an answer, so on a phone the journeys aren't pushed down.

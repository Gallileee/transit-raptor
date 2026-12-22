# Already left, earlier and later, an installable app

Date: 2026-12-22. Three changes, one commit each.

## 1. Journeys that have already left

"Arrive by 09:00" asked at 08:30 can answer with journeys of 07:58 and 08:20.

**Decision: say so, don't leave them out.** The search gives the *last* journey for each number of
changes, so there is nothing to put in the place of one left out, and an empty answer would hide
why (the direct bus was at 07:58, you missed it). A vehicle that is late may still be caught, and
without live data nobody can tell. So they are marked, the first one that can still be caught is
selected, and when none can, the page offers to leave now.

- "Now" is the server's instant read in the feed's zone, against the service day of the answer: it
  holds for other dates and for deadlines after midnight (dated the day before).
- A minute counts until it is over, as on the departures board: 08:20 has left at 08:21.
- With live data, a journey leaves when its first vehicle does, less the walk to it. Vehicles due
  up to 30 minutes ago are asked about (Golemio keeps 30), also after midnight.
- It goes for every search, not only "arrive by": the button "Earlier" (below) needs it too.
- When everything has left, one line says it, not a mark on every journey (an old link).

## 2. Earlier and later

Let P be every journey worth taking: none leaves later, arrives earlier and changes less often than
another. "Every journey" shows a stretch of P; the short list shows a few of it. So both can be
continued the same way: **earlier and later add the next three journeys of P** beyond the ones
shown. Between those of the short list (20:06 with a change, 20:29 direct) there can be others it
left out. "Later" would jump over them, so they are added too, on top of the three. Nor does a
step stop between two that leave in the same minute.

"Before" and "after" are only right if a search and its mirror agree. They didn't always: RAPTOR
forgot a vehicle's arrival at a stop reached sooner on foot in an earlier round, though only from
the vehicle may one walk on. Fixed in raptor.ts, as the real feed showed (Zdická to Kobylisy).

**Within walking distance** (added after independent testing) a search from a fixed time says
nothing when walking right away is faster than waiting for the next vehicle, though that vehicle is
faster than walking later. "Later" took the empty answer for the end of the day. A journey is worth
taking there if it beats setting off on foot when it leaves, which is also what the first list
shows; a range search over hour after hour finds these. The walk itself isn't listed (it leaves at any
time) but said above the list: "On foot it is about 4 min."

**Bounded work** (also after testing: one request blocked the server for 16 s). Searches are
generators that the server runs in slices of 15 ms, letting other requests in between; each side
stops after 3 s of its own work and says so. A list's own window isn't walked through again.

- The API takes `earlier=N` and `later=N` (steps of three) with the search as it was. The answer is
  a function of the URL: a reload or a shared link gives the same list, and cancelled trips, live
  delays and "already left" work for the added journeys as for the rest.
- A step goes on into the service day before or after, whose own timetable is used for it, and
  stops there or at the feed's last date, where only some lines run. Times stay in terms of the
  date searched ("05:10 (+1)").
- Arriving by: later journeys miss the deadline, and say so.
- The page keeps the selected journey and the map as they are, keeps the focus on the button, and
  says how many were added. It continues the search shown, not what is typed in the form since.

Rejected: moving the time by the window (skips or repeats journeys, and changes the deadline), and
the page merging separate answers (a reload would lose them; cancelled trips would come back).

## 3. Icons for installing

`npm run icons` draws `web/favicon.svg` into PNGs (192, 512, 512 maskable with the drawing inside the
safe zone) with the Playwright that is already there for tests. The SVG stays the only source.

## Acceptance criteria

1. Marked on the page, in the API (`left`) and by the CLI; a late vehicle isn't; other dates and
   deadlines after midnight are right in any device zone.
2. On the test feed and on PID, the journeys added are those of a brute-force P, none missing.
3. A reload shows the same list. Steps end with a reason. Works by keyboard and at 375 px.
4. The browser reports no installability errors on localhost.

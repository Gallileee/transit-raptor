# Delays stay current while the page is open

Date: 2026-12-27.

## Why this, and not the reload

The first next step was that `--reload` blocks the server while a new feed is read. Measured on PID
(28 threads, Node 26), as the longest gaps between 1 ms timer ticks: 158, 98, 59 and 47 ms while reading the CSV files
and writing the cache, 119 ms from the cache. A worker thread whose result is copied back still
blocks 113 ms. That is once a day and hardly noticed, so it stays a documented limit.

A person who looks up the 08:25 at 08:00 sees the 08:00 delays until 08:25, though: the page asked
again only when a journey should have left. That is the wrong answer at the moment it matters.

## Decisions

1. **The server says when to ask again** (`refreshAt`, by its own clock as `leftAt`), as only it knows
   which rides have live data: 30 s from now while a ride shown leaves within the hour or is late
   and still to come; else when the first ride comes within the hour; null without live data or
   when all have gone. An answer that took long to make is asked for again after 20 times as long, so one page
   costs the server at most a twentieth of its time. Without an answer the page waits 30 s, then twice as
   long each time, up to 2 minutes.
2. **The list isn't searched anew under the reader**, as before: only what changed is redrawn. A popup
   open on the map stays open.
3. **A ride cancelled since** is planned around by the server, so its journey is missing from the new
   answer. Without care the page would go on showing it as if it ran. It is marked cancelled, a line above the
   list says so, and a button shows the new journeys: the person decides when the list changes.
   It stays marked while the source fails: that answer knows of no cancelled rides.
4. **How old the delays are is said** ("Delays as of 08:03:20"), also when the server can't be reached. Not in
   the status line, which screen readers read out at each change.

## Acceptance

- `refreshAt`: unit tests for each case in 1.
- In the browser: a delay changes in place with selection, focus and open lists kept; a cancelled ride
  is marked and replaced on request; an unreachable server and a paused source are said; no request from a hidden
  page; none without `refreshAt`.
- With the real feed and a stand-in Golemio: a delay that grows shows up within about 30 s.

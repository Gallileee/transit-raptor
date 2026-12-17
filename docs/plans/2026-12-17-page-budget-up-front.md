# A paged board checks its request budget before the first page

Date: 2026-12-17. From PROGRESS next step 3 (code review of 12-12).

## Problem

A key may send 20 requests in 8 s. A board that wants more than 100 departures is asked for in
pages (at most 5). Each page spends one request on its own, so when the window is nearly full the
first pages go out and a later one is refused: the board then fails as a whole ("paused"), and
the pages it did send were spent for nothing, which makes the next board's refusal more likely.

## Change (smallest that meets the criteria)

In `GolemioRealtime.pages`, before the first request, count the pages the query may need,
`min(MAX_PAGES, ceil(limit / PAGE))`, and refuse with `RateLimitedError` when the window hasn't
room for all of them. The wait it gives is until enough of the oldest requests are 8 s old.
The per-page check stays (another board may spend the room between two pages).

## Acceptance criteria

1. With 17 requests in the window, a query that may need 5 pages sends nothing and fails with
   `RateLimitedError`, message "over the key's 20 requests in 8 s, paused for N s", and
   `retryAfterMs` until the 2nd oldest request is 8 s old (room for 5).
2. With the same 17, a query wanting at most 100 departures (1 page) is still sent.
3. Once that time has passed the paged query is sent and answers in full.
4. A query that may need pages but whose first answer isn't full still sends just one request
   when there is room (no change to paging).
5. All existing tests, typecheck and build pass; README/CHANGELOG say so.

## Out of scope

Reserving slots across concurrent boards; guessing pages from the time window.

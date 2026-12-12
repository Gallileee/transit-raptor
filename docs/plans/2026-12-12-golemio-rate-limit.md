# Golemio rate limits: back off, stay under the limit, and say so: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** When Golemio rate-limits the key (HTTP 429), the planner stops asking until Golemio
says it may (`Retry-After`), doesn't send requests it already knows would go over the key's
limit (20 in 8 s), and the page, the board and the CLI say "live delays paused" instead of the
generic "live delays unavailable".

**Why:** PROGRESS.md 2026-12-12, next step 3. A 638-pair scan hit the limit after about 150
rides. Today a 429 is treated like any failure: every board refresh and every search keeps
asking (and keeps getting 429), and the page can't tell "Golemio is down" from "too many
requests, back soon".

**Architecture:** `src/realtime.ts`: `RateLimitedError extends RealtimeError` with
`retryAfterMs`. `GolemioRealtime` keeps the send times of the last 8 s and a `pausedUntil`
instant. A 429 sets `pausedUntil` from `Retry-After` (seconds or an HTTP date; missing or
unreadable: 8 s; at most 60 s). While paused, or when a page would be the 21st request in 8 s,
`departures()` fails with `RateLimitedError` without a request. `Planner.ask` maps that error to
`live: "limited"`; the pages and the CLI print their sentence.

**Spec:** PROGRESS.md 2026-12-12, next step 3.

## Global constraints

- No new dependencies. The key's limit comes from Golemio's docs (already quoted in
  realtime.ts). `live` gains one value, `"limited"`; `"error"` keeps its meaning.
- A later page that is limited fails the whole answer, as any failing page does today (a board
  with delays for only its first half would look complete).

## Acceptance criteria

1. A 429 with `Retry-After: 30` rejects with `RateLimitedError` (`retryAfterMs` 30 000); for the
   next 30 s (fake clock) no request reaches Golemio and each call rejects the same way, with
   the time left; after 30 s it asks again.
2. `Retry-After` as an HTTP date is read; missing or unreadable means 8 s; more than 60 s is
   capped at 60 s.
3. With 20 requests sent in the last 8 s, a 21st is not sent (`RateLimitedError`, the time until
   the oldest leaves the window); once it does, the request is sent.
4. `/api/plan` and `/api/departures` answer `live: "limited"` when the source is rate-limited;
   the server logs "live: no delays (rate limited (429), paused for N s); showing the timetable" at most
   once a minute (the same throttle as other failures).
5. The page: "· live delays paused (too many requests to PID)"; the board: "· live delays
   paused (too many requests to PID), timetable times"; the CLI `departures`: "(live delays
   paused: too many requests)". Covered by unit and e2e tests.
6. typecheck, unit tests, build, e2e green; mutants on the new branches caught.

## Tasks

1. realtime.ts: `RateLimitedError`, `retryAfterMs(header, now)`, pause on 429, sliding window
   (tests first, fake Golemio sends `Retry-After`).
2. service.ts: `"limited"` state and log line (tests first).
3. cli.ts, web/app.js, web/departures.js: the sentences (unit + e2e tests first).
4. README, CHANGELOG (Unreleased), PROGRESS.md.

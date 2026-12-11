# Clock-change note on the command line and the board: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** The page already says when the clocks change during a journey. The command line
(`plan` and `departures`) and the departures board say it too, so "02:30 -> 02:10 (40 min)" or a
board whose times jump back an hour reads as intended.

**Architecture:** `formatJourney` takes an optional `ClockChange` and prints one line under the
header; `cli.ts` passes `clockChangeBetween(...)` for each journey. `DeparturesResponse` gets
`clockChange` (the change between the board's time and its last listed departure, or `null`);
the CLI's `departures` and `web/departures.js` print one sentence for it.

**Spec:** PROGRESS.md, 2026-12-07, next step 1.

## Global constraints

- No new dependencies. `clockChange` is `null` whenever there's no change, so the answer's shape
  doesn't depend on the date (as on journeys).
- The sentences say only what the clock does. English, like the rest of the CLI and pages.

## Acceptance criteria

1. `plan` on 25 Oct 2026 at 02:00 (test feed in Prague's zone) prints, under "02:30 -> 02:10
   (40 min, direct)": `  The clocks go back from 03:00 to 02:00 during this journey: it takes an hour longer than its times suggest.`
   A journey without a change prints no such line (existing CLI test unchanged).
2. `/api/departures` for Alpha on 25 Oct at 02:00 with `limit: 3` (a departure after the
   change) has `clockChange: { before: "03:00", after: "02:00", minutes: -60 }`; with `limit: 2`
   (both before 03:00 summer time) and on an ordinary day: `null`.
3. The CLI `departures` prints `The clocks go back from 03:00 to 02:00 during these departures: times after the change are an hour earlier on the clock.`
   under its heading when `clockChange` is set.
4. The board shows the same sentence (`#clock-note`) when the answer has `clockChange`, and
   hides it when a later refresh has none (e2e with a routed answer).
5. typecheck, vitest (also in TZ=UTC), e2e (Edge) pass; mutants on the new branches caught.

## Tasks

1. `formatJourney(..., change?)` + CLI `plan` (test first in tests/clock-change.test.ts).
2. `DeparturesResponse.clockChange` in service.ts (planner tests first).
3. CLI `departures` line + board note in web/departures.js/.html (CLI test, e2e).
4. README / PROGRESS / CHANGELOG (Unreleased).

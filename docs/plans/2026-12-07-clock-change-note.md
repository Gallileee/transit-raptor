# Clock-change note Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A journey that crosses the moment the clocks change says so, in the API and on the page,
so "02:30 → 02:10, 40 min" on 25 Oct reads as intended instead of as a bug.

**Architecture:** `time.ts` finds a clock change between two times of a service day (fast path:
same UTC offset at both ends means none). `service.ts` adds `clockChange` to every journey of an
answer. `web/app.js` shows one sentence under the journey's title when it is set.

**Tech Stack:** TypeScript (Node 22+), vitest, plain JS page, Playwright e2e (Edge).

**Spec:** PROGRESS.md, 2026-12-03, next step 1.

## Global Constraints

- No new dependencies. Times in the API stay strings on the clock (`"03:00"`).
- `clockChange` is `null` on every journey that doesn't cross a change (the ordinary case), so
  the answer's shape doesn't depend on the date.
- Page copy is English like the rest of the page; no claims beyond what the clock does.

## Review Focus

- A journey that ends exactly at the change instant, or starts exactly at it: no note (nothing
  is read on two clocks). Covered by a boundary test in Task 1.
- An ordinary day, the day before a change (night buses past midnight) and a zone with no DST
  (UTC): `null`. Covered in Task 1.
- The spring change: the note says the clocks go forward (a 20-minute ride reading "01:50 → 03:10").
- A fallback/alternative journey (`fallback.journey`) uses the same `journeyJson`, so it gets the
  field too; the page shows the note only on the main list.
- Performance: `journeyJson` runs for every journey of a list; the check is two offset lookups.

---

### Task 1: `clockChangeBetween` in time.ts

**Files:** Modify `src/time.ts`; Test `tests/clock-change.test.ts`

**Interfaces:**
- Produces: `export interface ClockChange { at: number; before: string; after: string; minutes: number }`
  and `clockChangeBetween(date: ServiceDate, from: number, to: number, zone: string): ClockChange | undefined`
  (`at` = seconds of `date`'s service day; `before` = what the clock reaches, `after` = what it
  then shows; `minutes` = -60 back, +60 forward).

- [ ] Failing tests: 25 Oct 2026 Prague, timetable 01:30→02:10 (clock 02:30→02:10) gives
  `{ before: "03:00", after: "02:00", minutes: -60 }` with `at` = h(2); 29 Mar 2026 02:50→03:10 (clock 01:50→03:10, `at` = h(3))
  gives `{ before: "02:00", after: "03:00", minutes: 60 }`; 25 Oct 00:00→h(2) (ends at the change)
  and h(2)→h(3) (starts at it) give `undefined`; ordinary day, 24 Oct 24:00→27:40 (the night bus,
  crossing at the timetable's 27:00), and UTC zone: as expected (`undefined` / a change / `undefined`).
- [ ] Implement: offsets at both ends equal → `undefined`; else bisect seconds for the first
  second with the later offset; `before` = clock one second earlier + 1 s, `after` = clock at it.
- [ ] Tests pass; commit.

### Task 2: API field and page note

**Files:** Modify `src/service.ts` (`journeyJson`), `web/app.js` (`journeyItem`), `web/style.css`;
Test `tests/clock-change.test.ts` (planner), `e2e/` (new spec on the all-year Prague copy).

- [ ] Failing test: planner answer for 25 Oct at 02:00 has the EARLY journey with
  `clockChange: { before: "03:00", after: "02:00", minutes: -60 }` and an 24 Oct daytime journey
  has `clockChange: null`.
- [ ] Implement in `journeyJson` with the journey's `departure`/`arrival` (timetable seconds).
- [ ] Page: under the title, `p.clock-note`: back → "The clocks go back from 03:00 to 02:00 during
  this journey, so it arrives at an earlier hour than it leaves." forward → "The clocks go forward
  from 02:00 to 03:00 during this journey, so it looks an hour longer than it is."
- [ ] e2e: the note is visible for 25 Oct 02:00 and absent on an ordinary day; screenshots 375/1440.
- [ ] typecheck, unit, e2e pass; commit.

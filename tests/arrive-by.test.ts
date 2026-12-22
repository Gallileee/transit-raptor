/**
 * Searches by arrival time, on the test feed (Tuesday 10 Nov 2026).
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { arriveBy } from "../src/arrive-by.js";
import { loadFeed } from "../src/gtfs.js";
import { departureTimes, type Journey, plan } from "../src/raptor.js";
import { StopIndex } from "../src/stops.js";
import { formatClock, parseClock, parseDate } from "../src/time.js";
import { arrival, buildTimetable } from "../src/timetable.js";

const MINI = join(import.meta.dirname, "fixtures", "mini");
const DAY = 24 * 3600;

async function setup(stepFree = false) {
  const feed = await loadFeed(MINI, parseDate("2026-11-10"));
  const timetable = buildTimetable(feed, { stepFree });
  const index = new StopIndex(feed.stops);
  const stops = (name: string) => (index.find(name) as { stops: number[] }).stops;
  const query = (from: string, to: string, by: string, windowMinutes = 60, maxTransfers = 4) => ({
    from: stops(from),
    to: stops(to),
    arriveBy: parseClock(by),
    maxTransfers,
    window: windowMinutes * 60,
  });
  return { feed, timetable, query };
}

/** "08:05->08:30 0" */
const brief = (j: Journey) => `${formatClock(j.departure)}->${formatClock(j.arrival)} ${j.transfers}`;

describe("arriveBy", () => {
  it("leaves as late as is still there in time, for each number of transfers", async () => {
    const { timetable, query } = await setup();
    expect(arriveBy(timetable, query("Alpha", "Delta", "08:30")).map(brief)).toEqual(["08:05->08:30 0", "08:10->08:25 1"]);
  });

  it("counts the deadline itself, to the minute", async () => {
    const { timetable, query } = await setup();
    expect(arriveBy(timetable, query("Alpha", "Delta", "08:29")).map(brief)).toEqual(["08:10->08:25 1"]);
    expect(arriveBy(timetable, query("Alpha", "Delta", "08:24")).map(brief)).toEqual(["08:00->08:15 1"]);
  });

  it("lists every journey worth taking that arrives in the window", async () => {
    const { timetable, query } = await setup();
    expect(arriveBy(timetable, query("Alpha", "Delta", "08:30"), true).map(brief)).toEqual([
      "08:00->08:15 1",
      "08:05->08:30 0",
      "08:10->08:25 1",
    ]);
    // Arriving from 08:20 on: 08:15 is too early to be worth listing.
    expect(arriveBy(timetable, query("Alpha", "Delta", "08:30", 10), true).map(brief)).toEqual(["08:05->08:30 0", "08:10->08:25 1"]);
  });

  it("finds nothing when nothing gets there in time", async () => {
    const { timetable, query } = await setup();
    expect(arriveBy(timetable, query("Charlie", "Echo", "08:39"))).toEqual([]);
    expect(arriveBy(timetable, query("Alpha", "Alpha", "09:00"))).toEqual([]);
  });

  it("takes the first vehicle that makes the next change, not the last", async () => {
    const { feed, timetable } = await setup();
    const at = (id: string) => feed.stops.findIndex((s) => s.id === id);
    // Metro 11 is at Gamma at 09:10; metro 12 leaves the other platform at 09:12:30 and 09:20.
    // By 09:28 both get there: the first is no later a departure, and arrives earlier.
    const [journey] = arriveBy(timetable, { from: [at("A")], to: [at("E")], arriveBy: parseClock("09:30"), maxTransfers: 4, window: 0 });
    expect(brief(journey!)).toBe("09:00->09:20 1");
  });

  it("leaves out trips not to take", async () => {
    const { timetable, query } = await setup();
    const skip = new Set(["L1b", "L3express"]);
    expect(arriveBy(timetable, { ...query("Alpha", "Delta", "08:30"), skip }).map(brief)).toEqual(["08:00->08:15 1"]);
  });

  it("doesn't get off where that isn't allowed, nor board where that isn't", async () => {
    const { feed, query } = await setup();
    // The express no longer lets anyone off at Charlie, only on.
    const trips = feed.trips.map((t) => (t.id === "L3express" ? { ...t, canAlight: t.canAlight.map((flag, i) => (i === 1 ? 0 : flag)) } : t));
    const timetable = buildTimetable({ ...feed, trips });
    const direct = (from: string, to: string, by: string) => arriveBy(timetable, query(from, to, by, 0, 0)).map(brief);
    expect(direct("Alpha", "Charlie", "08:19")).toEqual(["08:00->08:10 0"]); // tram 1, not the express at 08:18
    expect(direct("Charlie", "Delta", "08:30")).toEqual(["08:18->08:30 0"]);
    expect(direct("Bravo", "Charlie", "08:04")).toEqual([]); // line 8 at 08:01 doesn't pick up at Bravo
  });

  it.each([false, true])("leaves as late as a search from every departure of the day finds (step-free: %s)", async (stepFree) => {
    const { feed, timetable: tt } = await setup(stepFree);
    let found = 0;
    for (let from = 0; from < feed.stops.length; from++) {
      for (let to = 0; to < feed.stops.length; to++) {
        if (from === to) continue;
        for (const maxTransfers of [0, 1, 4]) {
          const base = { from: [from], to: [to], maxTransfers };
          const all = departureTimes(tt, { ...base, departAt: -DAY, window: 3 * DAY }).flatMap((departAt) =>
            plan(tt, { ...base, departAt }),
          );
          // Every arrival there is, and a second before it.
          const arrivals = new Set(tt.patterns.flatMap((p) => p.trips.flatMap((_, t) => [...p.stops.keys()].map((i) => arrival(p, t, i)))));
          for (const by of [...arrivals].flatMap((t) => [t - 1, t, t + 90])) {
            const latest = Math.max(...all.filter((j) => j.arrival <= by).map((j) => j.departure));
            const got = arriveBy(tt, { ...base, arriveBy: by, window: 0 });
            const label = `${feed.stops[from]!.id} -> ${feed.stops[to]!.id} by ${formatClock(by)}, ${maxTransfers} transfers`;
            expect(Math.max(...got.map((j) => j.departure)), label).toBe(latest);
            expect(got.every((j) => j.arrival <= by && j.transfers <= maxTransfers), label).toBe(true);
            if (got.length > 0) found++;
          }
        }
      }
    }
    expect(found).toBeGreaterThan(500);
  });
});

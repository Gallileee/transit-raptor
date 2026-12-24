/**
 * A new date's timetable is built in slices, one date at a time, and what the dates have in
 * common only once. On the test feed: the same service on Mon 9 to Fri 13 Nov 2026.
 */
import { appendFileSync, cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Planner } from "../src/service.js";
import { parseDate } from "../src/time.js";
import { buildTimetable } from "../src/timetable.js";

const MINI = join(import.meta.dirname, "fixtures", "mini");
const now = () => new Date(2026, 10, 10, 7, 58);
const [monday, tuesday, wednesday] = ["2026-11-09", "2026-11-10", "2026-11-11"].map(parseDate) as [never, never, never];
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "transit-raptor-slices-"));
  cpSync(MINI, dir, { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("a new date's timetable", () => {
  it("lets other requests in while it is built", async () => {
    const trips = Array.from({ length: 100_000 }, (_, i) => `X${i}`);
    appendFileSync(join(dir, "trips.txt"), `\n${trips.map((id) => `L1,WK,${id},Charlie,1,`).join("\n")}\n`);
    appendFileSync(
      join(dir, "stop_times.txt"),
      `\n${trips.map((id) => `${id},10:00:00,10:00:00,A,1\n${id},10:05:00,10:05:00,B1,2`).join("\n")}\n`,
    );
    const planner = new Planner(dir, now, 3);
    await planner.feed(); // read, so that only the building is left
    let answered = 0;
    let done = false;
    const other = () => {
      answered++;
      if (!done) setImmediate(other);
    };
    setImmediate(other);
    const { feed } = await planner.load(tuesday);
    done = true;
    expect(feed.trips.length).toBeGreaterThan(100_000);
    expect(answered).toBeGreaterThan(0);
  });

  it("is the one built in one go, step-free or not, whichever date came first", async () => {
    const planner = new Planner(MINI, now, 3);
    const days = await Promise.all([monday, tuesday, wednesday].map((d) => planner.load(d)));
    const stepFree = await Promise.all(days.map((d) => d.stepFreeTimetable()));
    days.forEach((d, i) => {
      expect(d.timetable).toEqual(buildTimetable(d.feed));
      expect(stepFree[i]).toEqual(buildTimetable(d.feed, { stepFree: true }));
    });
    expect(days[2]!.timetable.footpaths).toBe(days[0]!.timetable.footpaths);
    expect(days[2]!.index).toBe(days[0]!.index);
    expect(stepFree[2]!.footpaths).toBe(stepFree[0]!.footpaths);
    expect(stepFree[0]!.footpaths).not.toBe(days[0]!.timetable.footpaths);
  });

  it("that can't be built doesn't stop the next one", async () => {
    appendFileSync(join(dir, "calendar.txt"), "\nBAD,1,0,0,0,0,0,0,20261101,20261130\n");
    appendFileSync(join(dir, "trips.txt"), "\nL1,BAD,Bad,Charlie,1,\n");
    appendFileSync(join(dir, "stop_times.txt"), "\nBad,10:00:00,10:00:00,NOWHERE,1\nBad,10:05:00,10:05:00,B1,2\n");
    const planner = new Planner(dir, now, 3);
    const [bad, good] = await Promise.allSettled([planner.load(monday), planner.load(wednesday)]);
    expect(bad).toMatchObject({ status: "rejected", reason: { message: expect.stringContaining("NOWHERE") } });
    expect(good.status).toBe("fulfilled");
  });
});

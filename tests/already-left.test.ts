/**
 * Journeys that have already left: marked in the API (`left`) and on the command line. On the
 * test feed, Tuesday 10 Nov 2026; Alpha -> Delta by 08:30 is 08:05 direct and 08:10 via Bravo.
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { Journey } from "../src/raptor.js";
import { type LiveDeparture, type LiveQuery, liveKey } from "../src/realtime.js";
import { hasLeft, Planner } from "../src/service.js";

const MINI = join(import.meta.dirname, "fixtures", "mini");
const at = (h: number, m: number, s = 0, day = 10) => new Date(2026, 10, day, h, m, s);

async function ask(now: Date, more = {}, live?: Record<string, Partial<LiveDeparture>>) {
  const planner = new Planner(MINI, () => now);
  const asked: LiveQuery[] = [];
  if (live) {
    const known = new Map(Object.entries(live).map(([key, d]) => [key, { delay: null, canceled: false, atStop: false, platform: null, ...d }]));
    planner.realtime = { departures: async (query) => (asked.push(query), known) };
  }
  const answer = await planner.plan({ from: "alpha", to: "delta", date: "2026-11-10", time: "08:30", arriveBy: true, ...more });
  return { answer, asked, left: answer.journeys.map((j) => `${j.departure} ${j.left}`) };
}

describe("journeys that have already left", () => {
  it("are marked once the minute they leave in is over", async () => {
    expect((await ask(at(8, 5, 59))).left).toEqual(["08:05 false", "08:10 false"]);
    expect((await ask(at(8, 6))).left).toEqual(["08:05 true", "08:10 false"]);
    expect((await ask(at(8, 11))).left).toEqual(["08:05 true", "08:10 true"]);
  });

  it("are marked in searches by departure too", async () => {
    expect((await ask(at(8, 3), { time: "08:00", arriveBy: false })).left).toEqual(["08:05 false", "08:00 true"]);
  });

  it("say from when they have left, by the server's clock", async () => {
    const leaving = async (now: Date, live?: Record<string, Partial<LiveDeparture>>) => {
      const { answer } = await ask(now, {}, live);
      expect(answer.answeredAt).toBe(now.toISOString());
      return answer.journeys.map((j) => j.leftAt);
    };
    const bus = liveKey("L3express", "A");
    expect(await leaving(at(8, 0))).toEqual([at(8, 6).toISOString(), at(8, 11).toISOString()]);
    expect((await leaving(at(8, 4), { [bus]: { delay: 150 } }))[0]).toBe(at(8, 8).toISOString());
    // Still at the stop: at least until this minute is over.
    expect((await leaving(at(8, 9, 30), { [bus]: { delay: 0, atStop: true } }))[0]).toBe(at(8, 10).toISOString());
    const night = (await ask(at(23, 0), { date: "2026-11-11", time: "00:30" })).answer.journeys;
    expect(night.find((j) => j.departure === "23:55")!.leftAt).toBe(at(23, 56).toISOString());
  });

  it("depend on the date: yesterday's have, tomorrow's haven't", async () => {
    expect((await ask(at(7, 0, 0, 11))).left).toEqual(["08:05 true", "08:10 true"]);
    expect((await ask(at(23, 0, 0, 9))).left).toEqual(["08:05 false", "08:10 false"]);
  });

  it("are right for a deadline after midnight, whose journeys are dated the day before", async () => {
    const night = { date: "2026-11-11", time: "00:30" };
    const before = await ask(at(23, 55), night);
    expect(before.answer.date).toBe("2026-11-10");
    expect(before.left).toContain("23:55 false");
    expect((await ask(at(0, 5, 0, 11), night)).left).toContain("23:55 true");
  });

  it("haven't while the first vehicle is late, or still at the stop", async () => {
    const bus = liveKey("L3express", "A");
    const late = await ask(at(8, 20), {}, { [bus]: { delay: 15 * 60 } });
    expect(late.left).toEqual(["08:05 false", "08:10 true"]);
    // Asked about from when it was due, 15 minutes ago.
    expect(late.asked[0]).toMatchObject({ from: "2026-11-10T08:20:00", before: 15, minutes: 61 });
    expect((await ask(at(8, 21), {}, { [bus]: { delay: 15 * 60 } })).left[0]).toBe("08:05 true");
    expect((await ask(at(8, 21), {}, { [bus]: { delay: 0, atStop: true } })).left[0]).toBe("08:05 false");
    // Not asked about vehicles due longer ago than Golemio keeps them.
    expect((await ask(at(8, 49), {}, { [bus]: { delay: 0 } })).asked).toEqual([]);
  });

  it("count a late vehicle after midnight too", async () => {
    const night = { from: "charlie", date: "2026-11-11", time: "00:30" };
    const live = { [liveKey("L5night", "C")]: { delay: 8 * 60 } };
    const { left, asked, answer } = await ask(at(0, 15, 0, 11), night, live);
    expect([left, answer.live]).toEqual([["00:10 (+1) false"], "on"]);
    expect(asked[0]).toMatchObject({ from: "2026-11-11T00:15:00", before: 5 });
    expect((await ask(at(0, 15, 0, 11), night)).left).toEqual(["00:10 (+1) true"]);
  });

  it("tell last night's run of a trip from tonight's", async () => {
    // Night bus 905 leaves Charlie at 00:10 every night; at 00:15 last night's is 8 minutes late.
    const live = { [liveKey("L5night", "C")]: { delay: 8 * 60 } };
    const request = { from: "charlie", date: "2026-11-11", time: "00:10", arriveBy: false, window: 1440, list: true, maxTransfers: 0 };
    const { left, answer } = await ask(at(0, 15, 0, 11), request, live);
    expect([left[0], left.at(-1)]).toEqual(["00:10 false", "00:10 (+1) false"]);
    const delays = answer.journeys.map((j) => j.legs.map((l) => (l.kind === "ride" ? l.delay : null)));
    expect([delays[0], delays.at(-1)]).toEqual([[8 * 60], [null]]);

    const planner = new Planner(MINI, () => at(0, 5, 0, 11));
    planner.realtime = { departures: async () => new Map([[liveKey("L5night", "C"), { delay: 8 * 60, canceled: false, atStop: false, platform: null }]]) };
    const board = await planner.departures({ stop: "charlie", date: "2026-11-11", time: "00:10", window: 1440, limit: 100 });
    expect(board.departures.filter((d) => d.line === "905").map((d) => [d.departure, d.delay])).toEqual([["00:10", 8 * 60], ["00:10 (+1)", null]]);
  });

  it("count the walk to the first vehicle", () => {
    const [walk, ride] = [
      { kind: "walk" as const, from: 0, to: 1, departure: 480 * 60, arrival: 485 * 60 },
      { kind: "ride" as const, routeId: "", tripId: "T", headsign: "", from: 1, to: 2, departure: 485 * 60, arrival: 500 * 60, stopCount: 1 },
    ];
    const journey: Journey = { legs: [walk, ride], departure: walk.departure, arrival: ride.arrival, transfers: 0 };
    const live = (delay: number, atStop = false) => ({ delay, atStop, canceled: false, platform: null });
    expect([480, 481].map((m) => hasLeft(journey, m * 60))).toEqual([false, true]);
    expect([483, 484].map((m) => hasLeft(journey, m * 60, live(180)))).toEqual([false, true]);
    expect(hasLeft(journey, 482 * 60, live(0, true))).toBe(true); // it is there now, five minutes away
  });
});

describe("the command line", () => {
  const run = async (now: Date, ...args: string[]) => {
    const out: string[] = [];
    const code = await main(["plan", "--gtfs", MINI, "--no-cache", "--from", "Alpha", "--to", "Delta", ...args], { out: (l) => out.push(l), err: () => {}, now: () => now });
    return { code, out: out.join("\n") };
  };

  it("marks the ones that have left", async () => {
    const { code, out } = await run(at(8, 6), "--arrive-by", "08:30");
    expect(code).toBe(0);
    expect(out).toContain("\n08:05 -> 08:30  (25 min, direct)  already left by the timetable\n");
    expect(out).toContain("\n08:10 -> 08:25  (15 min, 1 transfer)\n");
    expect(out).not.toContain("All of these");
  });

  it("says it once when all have", async () => {
    const { code, out } = await run(at(8, 15), "--arrive-by", "08:30");
    expect(code).toBe(0);
    expect(out.match(/already left/g)).toHaveLength(1);
    expect(out).toMatch(/\n\nAll of these have already left by the timetable\. Without --date, --time and --arrive-by the search starts now\.$/);
    expect((await run(at(9, 0), "--time", "08:05", "--max-transfers", "0")).out).toContain("\n\nThis journey has already left");
  });

  it("knows the date and midnight", async () => {
    expect((await run(at(0, 5, 0, 11), "--arrive-by", "00:30")).out).toContain("already left");
    expect((await run(at(23, 0), "--date", "2026-11-11", "--arrive-by", "00:30", "--window", "30")).out).not.toContain("already left");
  });
});

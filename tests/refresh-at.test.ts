/**
 * When a page left open should ask for its journeys again (`refreshAt`), on the test feed: Tuesday
 * 10 Nov 2026, Alpha -> Delta from 08:00: bus 300 at 08:05, or tram 1 at 08:00 and bus 200 at 08:08.
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type LiveDeparture, liveKey, RateLimitedError } from "../src/realtime.js";
import { Planner } from "../src/service.js";

const MINI = join(import.meta.dirname, "fixtures", "mini");
const at = (h: number, m: number, s = 0, day = 10) => new Date(2026, 10, day, h, m, s);
const iso = (h: number, m: number, s = 0, day = 10) => at(h, m, s, day).toISOString();

async function refreshAt(now: Date, live: Record<string, number> | Error | undefined, more = {}) {
  const planner = new Planner(MINI, () => now);
  if (live instanceof Error) planner.realtime = { departures: () => Promise.reject(live) };
  else if (live) {
    const known = new Map<string, LiveDeparture>(
      Object.entries(live).map(([key, delay]) => [key, { delay, canceled: false, atStop: false, platform: null }]),
    );
    planner.realtime = { departures: () => Promise.resolve(known) };
  }
  const answer = await planner.plan({ from: "alpha", to: "delta", date: "2026-11-10", time: "08:00", window: 0, ...more });
  return answer.refreshAt;
}

describe("refreshAt", () => {
  it("is null without live data", async () => {
    expect(await refreshAt(at(7, 58), undefined)).toBeNull();
  });

  it("is in 30 s while a ride leaves within the hour", async () => {
    expect(await refreshAt(at(7, 58), {})).toBe(iso(7, 58, 30));
    expect(await refreshAt(at(7, 0), {})).toBe(iso(7, 0, 30)); // the tram at 08:00
  });

  it("is in 30 s too when the source is paused", async () => {
    expect(await refreshAt(at(7, 58), new RateLimitedError("paused", 8000))).toBe(iso(7, 58, 30));
  });

  it("is when the first ride comes within the hour, if none does yet", async () => {
    expect(await refreshAt(at(6, 0), {})).toBe(iso(7, 0));
    expect(await refreshAt(at(20, 0, 0, 9), {})).toBe(iso(7, 0));
  });

  it("goes on for the rides of a journey under way", async () => {
    expect(await refreshAt(at(8, 7), {})).toBe(iso(8, 7, 30)); // bus 200 at 08:08 is still to come
  });

  it("goes on for a late vehicle still to come, and ends when all have gone", async () => {
    expect(await refreshAt(at(8, 8, 59), {})).toBe(iso(8, 9, 29)); // the minute it leaves in
    expect(await refreshAt(at(8, 9), {})).toBeNull();
    expect(await refreshAt(at(8, 9), { [liveKey("L3express", "A")]: 300 })).toBe(iso(8, 9, 30));
    expect(await refreshAt(at(8, 11), { [liveKey("L3express", "A")]: 300 })).toBeNull();
  });

  it("doesn't go on for one due over half an hour ago, which isn't asked about", async () => {
    const bus = { [liveKey("L3express", "A")]: 3600 };
    expect(await refreshAt(at(8, 35), bus)).toBe(iso(8, 35, 30));
    expect(await refreshAt(at(8, 36), bus)).toBeNull();
  });

  it("knows the day of a journey added from the next one", async () => {
    // Late in the evening, whose own journeys have gone: the first of the 11th is within the hour at `opens`.
    const planner = new Planner(MINI, () => at(20, 0));
    planner.realtime = { departures: () => Promise.resolve(new Map()) };
    const answer = await planner.plan({ from: "alpha", to: "delta", date: "2026-11-10", time: "20:00", window: 0, later: 5 });
    const rides = answer.journeys.flatMap((j) => (j.left ? [] : [Date.parse(j.leftAt)]));
    expect(answer.journeys.some((j) => j.departure.endsWith("(+1)"))).toBe(true);
    // leftAt is the end of the minute it leaves in.
    expect(Date.parse(answer.refreshAt!)).toBe(Math.min(...rides) - 60_000 - 3_600_000);
  });

  it("is later after an answer that took long", async () => {
    const planner = new Planner(MINI, () => at(7, 58));
    planner.realtime = { departures: () => new Promise((resolve) => setTimeout(() => resolve(new Map()), 1600)) };
    const answer = await planner.plan({ from: "alpha", to: "delta", date: "2026-11-10", time: "08:00", window: 0 });
    expect(Date.parse(answer.refreshAt!) - at(7, 58).getTime()).toBeGreaterThan(31_000);
  });

  it("goes on for a cancelled ride, which may run after all, when there is no journey around it", async () => {
    const planner = new Planner(MINI, () => at(23, 50));
    const { feed } = await planner.load({ year: 2026, month: 11, day: 10 });
    const known = new Map<string, LiveDeparture>();
    for (const trip of feed.trips) for (const s of trip.stops) known.set(liveKey(trip.id, feed.stops[s]!.id), { delay: null, canceled: true, atStop: false, platform: null });
    planner.realtime = { departures: () => Promise.resolve(known) };
    const answer = await planner.plan({ from: "alpha", to: "delta", date: "2026-11-10", time: "23:50", window: 0 });
    expect(answer.avoided.map((a) => a.departure)).toContain("23:55"); // the day's last one
    expect(answer.journeys).toEqual([]);
    expect(answer.refreshAt).toBe(iso(23, 50, 30));
  });

  it("is null when there are no journeys", async () => {
    expect(await refreshAt(at(7, 58), {}, { time: "23:59" })).toBeNull();
  });
});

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

  it("is null when there are no journeys", async () => {
    expect(await refreshAt(at(7, 58), {}, { time: "23:59" })).toBeNull();
  });
});

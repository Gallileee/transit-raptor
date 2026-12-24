/** web/trips.js: the trips kept in the browser. */
import { describe, expect, it } from "vitest";
import { forget, MAX_RECENT, readTrips, remember, setPinned, type Trip, writeTrips } from "../web/trips.js";

const trip = (from: string, more: Partial<Trip> = {}): Trip => ({ from, to: "Z", stepFree: false, pinned: false, ...more });
const names = (trips: Trip[]) => trips.map((t) => (t.pinned ? `*${t.from}` : t.from)).join(" ");
const stored = (text: string | null) => () => ({ getItem: () => text, setItem: () => {} });

describe("trips", () => {
  it("keeps the latest first, each once, and only so many", () => {
    let trips: Trip[] = [];
    for (const from of ["A", "B", "C", "A"]) trips = remember(trips, trip(from));
    expect(names(trips)).toBe("A C B");
    for (const from of ["D", "E", "F"]) trips = remember(trips, trip(from));
    expect(trips).toHaveLength(MAX_RECENT);
    expect(names(trips)).toBe("F E D A C");
  });

  it("keeps pinned ones on top, in place, and beyond the limit", () => {
    let trips = ["A", "B", "C"].reduce((all, from) => remember(all, trip(from)), [] as Trip[]);
    trips = setPinned(trips, trips[2]!, true);
    trips = setPinned(trips, trips[2]!, true);
    expect(names(trips)).toBe("*A *B C");
    for (const from of ["B", "D", "E", "F", "G", "H"]) trips = remember(trips, trip(from));
    expect(names(trips)).toBe("*A *B H G F E D");
    expect(names(setPinned(trips, trips[0]!, false))).toBe("*B A H G F E");
    expect(names(forget(trips, trips[1]!))).toBe("*A H G F E D");
  });

  it("tells a step-free trip from the same one without", () => {
    const trips = remember(remember([], trip("A")), trip("A", { stepFree: true }));
    expect(trips.map((t) => t.stepFree)).toEqual([true, false]);
    expect(forget(trips, trips[0]!)).toEqual([trip("A")]);
  });

  it("reads back what it wrote", () => {
    const kept = new Map<string, string>();
    const storage = () => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
    const trips = [trip("A", { pinned: true, stepFree: true }), trip("B")];
    writeTrips(storage, trips);
    expect(readTrips(storage)).toEqual(trips);
  });

  it("drops what isn't a trip, and does without storage", () => {
    for (const text of [null, "", "{", "null", "5", '{"from":"A"}']) expect(readTrips(stored(text))).toEqual([]);
    const mixed = [null, 1, {}, { from: "A" }, { from: "", to: "B" }, { from: "x".repeat(201), to: "B" }, { from: "A", to: "B", pinned: "yes" }, { from: "A", to: "B" }];
    expect(readTrips(stored(JSON.stringify(mixed)))).toEqual([{ from: "A", to: "B", stepFree: false, pinned: false }]);
    const blocked = () => {
      throw new Error("SecurityError");
    };
    expect(readTrips(blocked)).toEqual([]);
    expect(() => writeTrips(blocked, [trip("A")])).not.toThrow();
  });
});

/**
 * Small random networks, many of whose stops are within walking distance of each other, against a
 * search written another way: round after round over every trip, with no patterns, no pruning and
 * nothing kept between runs. What is worth taking has to match it, forwards and backwards in time.
 */
import { describe, expect, it } from "vitest";
import { earlierJourneys, laterJourneys } from "../src/around.js";
import { arriveBy } from "../src/arrive-by.js";
import type { Feed, Stop, Trip } from "../src/gtfs.js";
import { type Journey, Search } from "../src/raptor.js";
import { buildTimetable, directWalk, type Timetable } from "../src/timetable.js";

/** mulberry32: the same networks on every run. */
function random(seed: number) {
  return (n: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

const TEN = 10 * 3600;
const MAX_TRANSFERS = 3;

function network(pick: (n: number) => number): Timetable {
  const n = 5 + pick(7);
  const stops = Array.from({ length: n }, (_, index): Stop => ({
    index, id: `S${index}`, name: `S${index}`, lat: 50 + pick(8) * 0.001, lon: 14 + pick(8) * 0.0015,
    parent: "", locationType: 0, platform: "", level: undefined, wheelchair: 0,
  }));
  const trips: Trip[] = [];
  for (let route = 0; route < 2 + pick(6); route++) {
    const order = stops.map((s) => [pick(1000), s.index] as const).sort((a, b) => a[0] - b[0]).map(([, index]) => index).slice(0, 2 + pick(4));
    const minutes = order.map(() => 1 + pick(6));
    for (let run = 0; run < 1 + pick(5); run++) {
      let time = TEN + 60 * pick(90);
      const [arrivals, departures] = [new Int32Array(order.length), new Int32Array(order.length)];
      order.forEach((_, i) => {
        arrivals[i] = time;
        departures[i] = time += 60 * pick(2);
        time += 60 * minutes[i]!;
      });
      const all = new Uint8Array(order.length).fill(1);
      trips.push({
        id: `T${route}-${run}`, routeId: `R${route}`, headsign: "", stops: Int32Array.from(order), arrivals, departures,
        canBoard: all, canAlight: all, wheelchair: 0, shapeId: "", distances: new Float32Array(order.length),
      });
    }
  }
  const feed: Feed = {
    date: { year: 2026, month: 12, day: 15 }, stops, stopById: new Map(stops.map((s) => [s.id, s.index])),
    routes: new Map(), trips, transfers: [], pathways: [], stats: { stopTimesRead: 0, tripsInFeed: 0 },
  };
  return buildTimetable(feed);
}

/** The earliest arrival with each number of vehicles from 1 on, setting off at `start`. */
function reference(tt: Timetable, from: number, to: number, start: number): number[] {
  /** At `stop` at a time, by vehicle: there, or where one can walk from it. */
  const reach = (into: number[], stop: number, time: number) => {
    into[stop] = Math.min(into[stop]!, time);
    for (const f of tt.footpaths[stop]!) into[f.to] = Math.min(into[f.to]!, time + f.seconds);
  };
  let ready = tt.feed.stops.map(() => Infinity);
  reach(ready, from, start);
  const arrivals: number[] = [];
  for (let vehicles = 1; vehicles <= MAX_TRANSFERS + 1; vehicles++) {
    const next = [...ready];
    for (const trip of tt.feed.trips) {
      let on = false;
      trip.stops.forEach((stop, i) => {
        if (on) reach(next, stop, trip.arrivals[i]!);
        on ||= ready[stop]! <= trip.departures[i]!;
      });
    }
    ready = next;
    arrivals.push(ready[to]!);
  }
  return arrivals;
}

type Triple = readonly [departure: number, arrival: number, transfers: number];
const triple = (j: Journey): Triple => [j.departure, j.arrival, j.transfers];
const beats = (a: Triple, b: Triple) => a[0] >= b[0] && a[1] <= b[1] && a[2] <= b[2] && String(a) !== String(b);

/** Every journey worth taking: not beaten by another, nor by walking all the way. */
function worthTaking(tt: Timetable, from: number, to: number): Triple[] {
  const reach = [{ to: from, seconds: 0 }, ...tt.footpaths[from]!];
  const starts = new Set(tt.feed.trips.flatMap((t) => [...t.stops].flatMap((s, i) => reach.filter((r) => r.to === s).map((r) => t.departures[i]! - r.seconds))));
  const walk = tt.footpaths[from]!.find((f) => f.to === to)?.seconds ?? Infinity;
  const all = [...starts].flatMap((start) =>
    reference(tt, from, to, start).flatMap((arrival, k): Triple[] => (arrival < start + walk ? [[start, arrival, k]] : [])),
  );
  return all.filter((j) => !all.some((other) => beats(other, j))).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

describe("random networks", () => {
  it("earlier and later find every journey worth taking and no other, walkable or not", () => {
    const pick = random(1);
    const seen = { walkable: 0, far: 0, journeys: 0 };
    for (let round = 0; round < 250; round++) {
      const tt = network(pick);
      for (let pair = 0; pair < 4; pair++) {
        const [from, to] = [pick(tt.feed.stops.length), pick(tt.feed.stops.length)];
        if (from === to) continue;
        const query = { from: [from], to: [to], maxTransfers: MAX_TRANSFERS };
        const at = TEN + 60 * pick(80);
        const worth = worthTaking(tt, from, to);
        const found = [...earlierJourneys(tt, query, 0, at, false)].filter((j) => j !== undefined).map(triple);
        const later = [...laterJourneys(tt, query, at, 24 * 3600, false)].filter((j) => j !== undefined).map(triple);
        const name = `network ${round}, ${from} -> ${to} around ${at}`;
        expect(found.toSorted((a, b) => a[0] - b[0] || a[1] - b[1]), name).toEqual(worth.filter((j) => j[0] < at));
        expect(later.toSorted((a, b) => a[0] - b[0] || a[1] - b[1]), name).toEqual(worth.filter((j) => j[0] >= at));

        // Passing over those of a list by arrival, it finds the rest.
        const listed = { from: at - 60 * pick(60), until: at + 1 };
        const rest = [...earlierJourneys(tt, query, 0, at, false, listed)].filter((j) => j !== undefined).map(triple);
        const isListed = (j: Triple) => j[1] >= listed.from && j[1] < listed.until;
        expect(rest.filter((j) => !isListed(j)).toSorted((a, b) => a[0] - b[0] || a[1] - b[1]), name).toEqual(worth.filter((j) => j[0] < at && !isListed(j)));

        // The searches themselves agree with it too, forwards and by arrival.
        const best = reference(tt, from, to, at).filter((a, k, all) => a < Math.min(at + directWalk(tt, [from], [to]), ...all.slice(0, k)));
        expect(new Search(tt, { ...query, departAt: at }).run(at).map((j) => j.arrival), name).toEqual(best);
        for (const j of arriveBy(tt, { ...query, arriveBy: at, window: 0 })) expect(j.arrival, name).toBeLessThanOrEqual(at);

        seen[Number.isFinite(directWalk(tt, [from], [to])) ? "walkable" : "far"]++;
        seen.journeys += worth.length;
      }
    }
    expect(seen.walkable).toBeGreaterThan(200);
    expect(seen.far).toBeGreaterThan(200);
    expect(seen.journeys).toBeGreaterThan(1000);
  });

  it("a search run for one departure after another returns only what each improves", () => {
    const pick = random(2);
    let improvements = 0;
    for (let round = 0; round < 150; round++) {
      const tt = network(pick);
      const [from, to] = [pick(tt.feed.stops.length), pick(tt.feed.stops.length)];
      if (from === to) continue;
      const search = new Search(tt, { from: [from], to: [to], departAt: TEN, maxTransfers: MAX_TRANSFERS });
      const best = Array.from({ length: MAX_TRANSFERS + 1 }, () => Infinity);
      let walked = Infinity;
      for (let at = TEN + 90 * 60; at >= TEN; at -= 10 * 60) {
        walked = Math.min(walked, at + directWalk(tt, [from], [to]));
        const expected: number[] = [];
        reference(tt, from, to, at).forEach((arrival, k) => {
          const known = Math.min(best[k]!, k > 0 ? best[k - 1]! : walked);
          if (arrival < known) expected.push(arrival);
          best[k] = Math.min(known, arrival);
        });
        expect(search.run(at).map((j) => j.arrival), `network ${round}, ${from} -> ${to} at ${at}`).toEqual(expected);
        improvements += expected.length;
      }
    }
    expect(improvements).toBeGreaterThan(200);
  });
});

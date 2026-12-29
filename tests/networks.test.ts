/**
 * Small random networks, many of whose stops are within walking distance of each other, against a
 * search written another way: round after round over every trip, with no patterns, no pruning and
 * nothing kept between runs. What is worth taking has to match it, forwards and backwards in time.
 */
import { describe, expect, it } from "vitest";
import { earlierJourneys, laterJourneys } from "../src/around.js";
import { arriveBy, reachBy } from "../src/arrive-by.js";
import { leastTo, MAX_KNOWN } from "../src/bounds.js";
import type { Feed, Stop, Trip } from "../src/gtfs.js";
import { departureTimes, type Journey, once, profile, Search } from "../src/raptor.js";
import { reach } from "../src/reach.js";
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

function network(pick: (n: number) => number, size = 1): Timetable {
  const n = size * (5 + pick(7));
  const wide = 8 * Math.floor(Math.sqrt(size));
  const stops = Array.from({ length: n }, (_, index): Stop => ({
    index, id: `S${index}`, name: `S${index}`, lat: 50 + pick(wide) * 0.001, lon: 14 + pick(wide) * 0.0015,
    parent: "", locationType: 0, platform: "", level: undefined, wheelchair: 0,
  }));
  const trips: Trip[] = [];
  for (let route = 0; route < size * (2 + pick(6)); route++) {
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

/** Every journey worth taking that leaves by `until`: not beaten by another, nor by walking all the way. */
function worthTaking(tt: Timetable, from: number, to: number, maxTransfers = MAX_TRANSFERS, until = Infinity): Triple[] {
  const reach = [{ to: from, seconds: 0 }, ...tt.footpaths[from]!];
  const starts = new Set(tt.feed.trips.flatMap((t) => [...t.stops].flatMap((s, i) => reach.filter((r) => r.to === s).map((r) => t.departures[i]! - r.seconds))));
  const walk = tt.footpaths[from]!.find((f) => f.to === to)?.seconds ?? Infinity;
  const all = [...starts].filter((start) => start <= until).flatMap((start) =>
    reference(tt, from, to, start).flatMap((arrival, k): Triple[] => (k <= maxTransfers && arrival < start + walk ? [[start, arrival, k]] : [])),
  );
  return all.filter((j) => !all.some((other) => beats(other, j))).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

// Thousands of searches: a busy CI machine needs more than the usual 5 s.
describe("random networks", { timeout: 30_000 }, () => {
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

  it("a search over a window finds what separate searches do, with any number of changes", () => {
    const pick = random(3);
    let journeys = 0;
    for (let round = 0; round < 300; round++) {
      const tt = network(pick);
      const [from, to] = [pick(tt.feed.stops.length), pick(tt.feed.stops.length)];
      if (from === to || Number.isFinite(directWalk(tt, [from], [to]))) continue;
      const until = TEN + 60 * (30 + pick(60));
      const maxTransfers = pick(MAX_TRANSFERS + 1);
      const found = profile(tt, { from: [from], to: [to], departAt: TEN, window: until - TEN, maxTransfers }).map(triple).filter((j) => j[0] <= until);
      // One beaten only by a journey that leaves after the window may be there or not.
      const all = worthTaking(tt, from, to, maxTransfers).filter((j) => j[0] >= TEN && j[0] <= until);
      const inside = worthTaking(tt, from, to, maxTransfers, until).filter((j) => j[0] >= TEN);
      const name = `network ${round}, ${from} -> ${to}, ${maxTransfers} changes`;
      expect(found, name).toEqual(expect.arrayContaining(all));
      expect(inside, name).toEqual(expect.arrayContaining(found));
      journeys += inside.length;
    }
    expect(journeys).toBeGreaterThan(200);
  });

  it("of two equal ways it takes the one a search that follows everything takes", () => {
    const pick = random(8);
    let [ties, others, journeys] = [0, 0, 0];
    for (let round = 0; round < 2500; round++) {
      const { feed } = network(pick, 10);
      // Other lines that run along with half of the trips for a part of the way, at the very same times.
      const twins = feed.trips.filter(() => pick(2)).map((t, i): Trip => {
        const from = pick(t.stops.length - 1);
        const part = <T extends Int32Array | Uint8Array | Float32Array>(all: T) => all.slice(from) as T;
        return { ...t, id: `twin ${i}`, routeId: `twin of ${t.routeId} from ${from}`, stops: part(t.stops), arrivals: part(t.arrivals), departures: part(t.departures), canBoard: part(t.canBoard), canAlight: part(t.canAlight), distances: part(t.distances) };
      });
      const tt = buildTimetable({ ...feed, trips: pick(2) ? [...feed.trips, ...twins] : [...twins, ...feed.trips] });
      const [from, to] = [pick(tt.feed.stops.length), pick(tt.feed.stops.length)];
      if (from === to) continue;
      const query = { from: [from], to: [to], departAt: TEN + 60 * pick(60), window: 60 * pick(60), maxTransfers: 1 + pick(MAX_TRANSFERS) };
      const name = `network ${round}, ${from} -> ${to}`;
      const [quick, thorough] = [new Search(tt, query), new Search(tt, query, true)];
      const all = departureTimes(tt, query).flatMap((at) => {
        const [some, sure] = [quick.run(at), thorough.run(at)];
        some.forEach((j, i) => {
          if (JSON.stringify(j) === JSON.stringify(sure[i])) return;
          others++;
          expect([quick.tied.has(j), ...triple(j)], name).toEqual([true, ...triple(sure[i]!)]);
        });
        return sure;
      });
      ties += quick.tied.size;
      const found = query.window > 0 ? profile(tt, query) : once(tt, query);
      for (const j of found) expect(all.map((other) => JSON.stringify(other)), name).toContain(JSON.stringify(j));
      journeys += found.length;
    }
    expect(others).toBeGreaterThan(0); // rare here: on PID, 8 answers of 3,000 would be another way as good
    expect(ties).toBeGreaterThan(500);
    expect(journeys).toBeGreaterThan(1000);
  });

  it("the least time to a destination is never more than a journey takes, by any number of vehicles", () => {
    const pick = random(4);
    let compared = 0;
    for (let round = 0; round < 100; round++) {
      const tt = network(pick);
      const to = pick(tt.feed.stops.length);
      const { any, one } = leastTo(tt, [to])!;
      for (let from = 0; from < any.length; from++) {
        expect(any[from]).toBeLessThanOrEqual(one[from]!);
        for (const [departure, arrival] of from === to ? [] : worthTaking(tt, from, to)) {
          expect(any[from], `network ${round}, ${from} -> ${to}`).toBeLessThanOrEqual(arrival - departure);
          compared++;
        }
      }
    }
    expect(compared).toBeGreaterThan(300);
  });

  it("finds journeys all the same when a trip of the feed goes back in time", () => {
    const pick = random(5);
    let journeys = 0;
    for (let round = 0; round < 150; round++) {
      const { feed } = network(pick);
      const odd = feed.trips[pick(feed.trips.length)]!;
      const at = 1 + pick(odd.stops.length - 1);
      if (round % 2) odd.arrivals[at] = odd.departures[at] = odd.departures[at - 1]! - 60 * (1 + pick(20));
      else odd.departures[at] = odd.arrivals[at]! - 60 * (1 + pick(20));
      const tt = buildTimetable(feed);
      const [from, to] = [pick(feed.stops.length), pick(feed.stops.length)];
      if (from === to) continue;
      expect(leastTo(tt, [to])).toBeUndefined();
      const walk = TEN + directWalk(tt, [from], [to]);
      const best = reference(tt, from, to, TEN).filter((a, k, all) => a < Math.min(walk, ...all.slice(0, k)));
      expect(new Search(tt, { from: [from], to: [to], departAt: TEN, maxTransfers: MAX_TRANSFERS }).run(TEN).map((j) => j.arrival), `network ${round}`).toEqual(best);
      journeys += best.length;
    }
    expect(journeys).toBeGreaterThan(50);
  });

  it("how far one gets: the best, the usual and the worst time to every stop, over the minutes of a window", () => {
    const pick = random(9);
    const seen = { some: 0, all: 0, never: 0 };
    for (let round = 0; round < 150; round++) {
      const tt = network(pick);
      const n = tt.feed.stops.length;
      const from = [pick(n)];
      if (pick(3) === 0) from.push(pick(n));
      const minutes = pick(4) === 0 ? 0 : 1 + pick(40);
      const within = 60 * (5 + pick(60));
      const departAt = TEN + pick(60 * 60);
      const maxTransfers = pick(MAX_TRANSFERS + 1);
      const found = new Map(reach(tt, { from, departAt, minutes, within, maxTransfers }).map((r) => [r.stop, r]));
      for (let to = 0; to < n; to++) {
        const times = Array.from({ length: Math.max(1, minutes) }, (_, m) => {
          const at = departAt + 60 * m;
          const least = Math.min(...from.map((f) => (f === to ? at : reference(tt, f, to, at)[maxTransfers]!))) - at;
          return least <= within ? least : Infinity;
        }).sort((a, b) => a - b);
        const typical = times[Math.ceil(times.length / 2) - 1]!;
        const worst = times.at(-1)!;
        const expected = typical === Infinity ? undefined : { stop: to, best: times[0], typical, worst: worst === Infinity ? null : worst };
        expect(found.get(to), `network ${round}, ${from} -> ${to} from ${departAt}, ${minutes} min, within ${within}`).toEqual(expected);
        seen[typical === Infinity ? "never" : worst === Infinity ? "some" : "all"]++;
      }
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(50);
  });

  it("from how far one gets there by a time: the best, the usual and the worst from every stop, over the minutes of a window", () => {
    const pick = random(11);
    const seen = { some: 0, all: 0, never: 0 };
    for (let round = 0; round < 100; round++) {
      const tt = network(pick);
      const n = tt.feed.stops.length;
      const to = [pick(n)];
      if (pick(3) === 0) to.push(pick(n));
      const minutes = pick(4) === 0 ? 0 : 1 + pick(30);
      const within = 60 * (5 + pick(60));
      const by = TEN + 30 * 60 + pick(90 * 60);
      const maxTransfers = pick(MAX_TRANSFERS + 1);
      const found = new Map(reachBy(tt, { to, by, minutes, within, maxTransfers }).map((r) => [r.stop, r]));
      for (let from = 0; from < n; from++) {
        // One leaves for a trip, or walks all the way: [when, when there].
        const ways = [{ to: from, seconds: 0 }, ...tt.footpaths[from]!]
          .flatMap((walk) => tt.feed.trips.flatMap((t) => [...t.stops].flatMap((s, i) => (s === walk.to ? [t.departures[i]! - walk.seconds] : []))))
          .map((at) => [at, Math.min(...to.map((t) => reference(tt, from, t, at)[maxTransfers]!))] as const);
        const onFoot = Math.min(...to.map((t) => (t === from ? 0 : (tt.footpaths[from]!.find((f) => f.to === t)?.seconds ?? Infinity))));
        const times = Array.from({ length: Math.max(1, minutes) }, (_, m) => {
          const deadline = by - 60 * m;
          const least = Math.min(onFoot, ...ways.filter(([, there]) => there <= deadline).map(([at]) => deadline - at));
          return least <= within ? least : Infinity;
        }).sort((a, b) => a - b);
        const typical = times[Math.ceil(times.length / 2) - 1]!;
        const worst = times.at(-1)!;
        const expected = typical === Infinity ? undefined : { stop: from, best: times[0], typical, worst: worst === Infinity ? null : worst };
        expect(found.get(from), `network ${round}, ${from} -> ${to} by ${by}, ${minutes} min, within ${within}`).toEqual(expected);
        seen[typical === Infinity ? "never" : worst === Infinity ? "some" : "all"]++;
      }
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(30);
  });

  it("keeps the least times of the destinations used last, not of all", () => {
    const tt = network(random(6));
    const first = leastTo(tt, [0]);
    for (let i = 1; i < MAX_KNOWN; i++) leastTo(tt, [0, i]);
    expect(leastTo(tt, [0])).toBe(first); // still there, and used last now
    leastTo(tt, [1]);
    expect(leastTo(tt, [0])).toBe(first);
    for (let i = 0; i < MAX_KNOWN; i++) leastTo(tt, [1, i]);
    expect(leastTo(tt, [0])).not.toBe(first);
    expect(leastTo(tt, [0])).toEqual(first);
  });

  it("scans from the origin only what leaves at that moment, and nothing too late for the destination", () => {
    const pick = random(7);
    let scans = 0;
    for (let round = 0; round < 100; round++) {
      const tt = network(pick);
      const [from, to] = [pick(tt.feed.stops.length), pick(tt.feed.stops.length)];
      const query = { from: [from], to: [to], departAt: TEN, window: 90 * 60, maxTransfers: MAX_TRANSFERS };
      const get = (all: Timetable["patterns"], key: string | symbol) => {
        if (typeof key === "string" && /^\d+$/.test(key)) scans++;
        return Reflect.get(all, key);
      };
      profile({ ...tt, patterns: new Proxy(tt.patterns, { get }) }, query);
    }
    expect(scans).toBeLessThan(6000); // 4694 when written; 12012 with every pattern of the origin scanned each time
  });
});

it("a journey at the end of the window isn't lost to one just after it that arrives at the same time", () => {
  // From C to A until 10:37: bus 1 at 10:21, or at 10:37 on foot to B for bus 2. Bus 3 leaves C itself at 10:40 and
  // is at A at 10:44 as well: just as good, but too late for this window.
  const place = (index: number): Stop => ({
    index, id: `S${index}`, name: `S${index}`, lat: 50 + index, lon: 14, parent: "", locationType: 0, platform: "", level: undefined, wheelchair: 0,
  });
  const bus = (n: number, stops: number[], times: number[]): Trip => ({
    id: `bus ${n}`, routeId: `R${n}`, headsign: "", stops: Int32Array.from(stops), arrivals: Int32Array.from(times), departures: Int32Array.from(times),
    canBoard: new Uint8Array(stops.length).fill(1), canAlight: new Uint8Array(stops.length).fill(1), wheelchair: 0, shapeId: "", distances: new Float32Array(stops.length),
  });
  const [a, b, c] = [0, 1, 2];
  const stops = [a, b, c].map(place);
  const tt = buildTimetable({
    date: { year: 2026, month: 12, day: 15 }, stops, stopById: new Map(stops.map((s) => [s.id, s.index])), routes: new Map(),
    trips: [bus(1, [c, a], [37260, 37500]), bus(2, [b, a, c], [38400, 38640, 38880]), bus(3, [c, a], [38400, 38640])],
    transfers: [{ from: c, to: b, seconds: 180 }], pathways: [], stats: { stopTimesRead: 0, tripsInFeed: 0 },
  });
  const found = profile(tt, { from: [c], to: [a], departAt: 37020, window: 1200, maxTransfers: 0 });
  expect(found.map((j) => [j.departure, j.arrival, j.legs.length])).toEqual([[37260, 37500, 1], [38220, 38640, 2]]);
});

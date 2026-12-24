/**
 * The data layout RAPTOR scans: trips grouped into *patterns*, and walking connections.
 *
 * A pattern is a set of trips that stop at exactly the same stops in the same order (with the
 * same boarding rules). Within a pattern the trips are sorted by departure, and no trip may
 * overtake another; RAPTOR relies on that to find "the earliest trip I can still catch here"
 * with a binary search. Trips that do overtake (an express on the same stops) go to a pattern
 * of their own.
 *
 * A step-free timetable (TimetableOptions.stepFree) is built from the same feed: without trips
 * whose vehicle can't take a wheelchair, without getting on or off at stops marked as having no
 * step-free access, and with changes inside stations that avoid stairs and escalators. Stops and
 * trips without information (wheelchair 0) stay in; the API marks them as unconfirmed.
 *
 * Times of a pattern are one flat Int32Array: for trip t and stop position i,
 * times[(t * n + i) * 2] is the arrival and times[(t * n + i) * 2 + 1] the departure.
 */
import { distanceMetres, METRES_PER_DEGREE } from "./geo.js";
import type { Feed, Trip } from "./gtfs.js";
import { finish, type InPieces } from "./pieces.js";
import { DEFAULT_STATION, findingStationTransfers, type StationOptions } from "./stations.js";

export interface Pattern {
  readonly index: number;
  readonly routeId: string;
  readonly stops: Int32Array;
  readonly canBoard: Uint8Array;
  readonly canAlight: Uint8Array;
  readonly trips: Trip[];
  readonly times: Int32Array;
}

export interface Footpath {
  readonly to: number;
  readonly seconds: number;
  /** A change inside a station that goes out to the street and back in (see stations.ts). */
  readonly street?: true;
}

export interface WalkOptions {
  /** Longest walk between two stops, in metres (straight line). */
  readonly maxMetres: number;
  /** Walking speed in metres per second. */
  readonly speed: number;
  /** Straight-line distance times this factor approximates the real path. */
  readonly detour: number;
  /** Shortest walk between two different stops, in seconds (stairs, crossing, finding the platform). */
  readonly minSeconds: number;
  /**
   * Extra seconds per level of height difference (levels.txt), for escalators and stairs: two
   * metro platforms 90 m apart but two levels apart, like line A and B at Mustek, are a
   * three-minute change, not one.
   */
  readonly secondsPerLevel: number;
}

/**
 * Deliberately cautious. Compared with the official PID planner (IDOS) on 10 Nov 2026, no choice
 * of these numbers matches every station: IDOS needs at least 3 min for Mustek B->A (86 m,
 * 2 levels) but under 3 min for Nadrazi Veleslavin metro->trolleybus (140 m, 3 levels), the
 * opposite of what distance and depth predict. IDOS uses times specific to each station.
 * Erring long only hides a connection; erring short suggests a change that fails in reality,
 * so these values err long (Mustek: 183 s, as IDOS; Veleslavin: 290 s, IDOS about 2 min).
 * pathways.txt (corridors, escalators, stairs inside stations) is the real fix; see PROGRESS.md.
 */
export const DEFAULT_WALK: WalkOptions = {
  maxMetres: 300,
  speed: 1.2,
  detour: 1.3,
  minSeconds: 60,
  secondsPerLevel: 45,
};

export interface TimetableOptions {
  readonly walk?: WalkOptions;
  readonly station?: StationOptions;
  /** Only vehicles, stops and changes usable with a wheelchair (see the top of this file). */
  readonly stepFree?: boolean;
  /** Those of another date of the same feed (findingFootpaths), as they are the same every day. */
  readonly footpaths?: Footpath[][];
}

export interface Timetable {
  readonly feed: Feed;
  readonly stepFree: boolean;
  readonly patterns: Pattern[];
  /** For each stop: the patterns stopping there and the position(s) in them. */
  readonly stopPatterns: { pattern: number; position: number }[][];
  /** For each stop: where one can walk to, and how long it takes. */
  readonly footpaths: Footpath[][];
}

/** Whether the walk from `from` to `to` goes out to the street and back into the station. */
export function viaStreet(tt: Timetable, from: number, to: number): boolean {
  return tt.footpaths[from]!.some((f) => f.to === to && f.street === true);
}

export function arrival(p: Pattern, trip: number, position: number): number {
  return p.times[(trip * p.stops.length + position) * 2]!;
}

export function departure(p: Pattern, trip: number, position: number): number {
  return p.times[(trip * p.stops.length + position) * 2 + 1]!;
}

export function buildTimetable(feed: Feed, options: TimetableOptions = {}): Timetable {
  return finish(buildingTimetable(feed, options));
}

/** Trips, patterns or stops worked on between two yields: about a millisecond or two each. */
const PIECE = 1000;

export function* buildingTimetable(feed: Feed, options: TimetableOptions = {}): InPieces<Timetable> {
  const { stepFree = false } = options;
  const trips = stepFree ? feed.trips.filter((t) => t.wheelchair !== 2).map((t) => stepFreeStops(feed, t)) : feed.trips;
  const groups = new Map<string, Trip[]>();
  let grouped = 0;
  for (const trip of trips) {
    if (++grouped % PIECE === 0) yield;
    const key = `${trip.routeId}|${trip.stops.join(",")}|${trip.canBoard.join("")}|${trip.canAlight.join("")}`;
    const group = groups.get(key);
    if (group) group.push(trip);
    else groups.set(key, [trip]);
  }

  const patterns: Pattern[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => a.departures[0]! - b.departures[0]! || a.arrivals.at(-1)! - b.arrivals.at(-1)!);
    for (const lane of splitOvertaking(group)) {
      patterns.push(makePattern(patterns.length, lane));
      if (patterns.length % PIECE === 0) yield;
    }
  }

  const stopPatterns: { pattern: number; position: number }[][] = feed.stops.map(() => []);
  for (const p of patterns) {
    if (p.index % PIECE === 0) yield;
    p.stops.forEach((stop, position) => stopPatterns[stop]!.push({ pattern: p.index, position }));
  }

  const footpaths = options.footpaths ?? (yield* findingFootpaths(feed, options));
  return { feed, stepFree, patterns, stopPatterns, footpaths };
}

/** The trip with getting on and off forbidden where the stop has no step-free access. */
function stepFreeStops(feed: Feed, trip: Trip): Trip {
  if (!trip.stops.some((s) => feed.stops[s]!.wheelchair === 2)) return trip;
  const blocked = (flags: Uint8Array) => flags.map((flag, i) => (feed.stops[trip.stops[i]!]!.wheelchair === 2 ? 0 : flag));
  return { ...trip, canBoard: blocked(trip.canBoard), canAlight: blocked(trip.canAlight) };
}

/** Split trips (sorted by first departure) into lanes in which no trip overtakes another. */
function splitOvertaking(trips: Trip[]): Trip[][] {
  const lanes: Trip[][] = [];
  for (const trip of trips) {
    const lane = lanes.find((l) => !overtakes(l[l.length - 1]!, trip));
    if (lane) lane.push(trip);
    else lanes.push([trip]);
  }
  return lanes;
}

/** True if `later` (departing no earlier) is ahead of `earlier` at some stop. */
function overtakes(earlier: Trip, later: Trip): boolean {
  for (let i = 0; i < earlier.stops.length; i++) {
    if (later.arrivals[i]! < earlier.arrivals[i]! || later.departures[i]! < earlier.departures[i]!) return true;
  }
  return false;
}

function makePattern(index: number, trips: Trip[]): Pattern {
  const first = trips[0]!;
  const n = first.stops.length;
  const times = new Int32Array(trips.length * n * 2);
  trips.forEach((trip, t) => {
    for (let i = 0; i < n; i++) {
      times[(t * n + i) * 2] = trip.arrivals[i]!;
      times[(t * n + i) * 2 + 1] = trip.departures[i]!;
    }
  });
  return { index, routeId: first.routeId, stops: first.stops, canBoard: first.canBoard, canAlight: first.canAlight, trips, times };
}

export { distanceMetres } from "./geo.js";

/**
 * Walking connections between stops: every pair closer than walk.maxMetres (found with a grid,
 * so it isn't a comparison of every stop with every other one), plus transfers.txt entries,
 * which win when they say a walk takes longer or shorter. A stop without a level counts as
 * street level (0). Stations with pathways.txt get their changes from stations.ts instead.
 * Nothing here depends on the date.
 */
export function* findingFootpaths(feed: Feed, options: TimetableOptions = {}): InPieces<Footpath[][]> {
  const { walk = DEFAULT_WALK, station = DEFAULT_STATION, stepFree = false } = options;
  const best = feed.stops.map(() => new Map<number, number>());
  const street = feed.stops.map(() => new Set<number>());
  const usable = feed.stops.filter((s) => s.locationType === 0 && Number.isFinite(s.lat) && Number.isFinite(s.lon));

  const cellDegrees = walk.maxMetres / METRES_PER_DEGREE;
  const cells = new Map<string, number[]>();
  const cellOf = (lat: number, lon: number): [number, number] => [
    Math.floor(lat / cellDegrees),
    Math.floor(lon / cellDegrees),
  ];
  for (const stop of usable) {
    const [cy, cx] = cellOf(stop.lat, stop.lon);
    const key = `${cy}:${cx}`;
    const cell = cells.get(key);
    if (cell) cell.push(stop.index);
    else cells.set(key, [stop.index]);
  }
  let looked = 0;
  for (const stop of usable) {
    if (++looked % PIECE === 0) yield;
    const [cy, cx] = cellOf(stop.lat, stop.lon);
    // A longitude degree is shorter than a latitude degree away from the equator, so the
    // search looks further in that direction.
    const reachX = Math.ceil(1 / Math.cos(stop.lat * (Math.PI / 180)));
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -reachX; dx <= reachX; dx++) {
        for (const other of cells.get(`${cy + dy}:${cx + dx}`) ?? []) {
          if (other === stop.index) continue;
          const o = feed.stops[other]!;
          const metres = distanceMetres(stop.lat, stop.lon, o.lat, o.lon);
          if (metres > walk.maxMetres) continue;
          const levels = Math.abs((stop.level ?? 0) - (o.level ?? 0));
          const seconds =
            Math.max(walk.minSeconds, Math.ceil((metres * walk.detour) / walk.speed)) + levels * walk.secondsPerLevel;
          best[stop.index]!.set(other, seconds);
        }
      }
    }
  }
  // Inside stations with pathways.txt, the path through the station replaces the estimate from
  // distance and levels (both ways: it can be shorter or longer). transfers.txt has the last word.
  const inside = yield* findingStationTransfers(feed, walk, station);
  if (stepFree) {
    // Where the station graph connects two stops only with stairs or escalators, there is no
    // step-free change, and the estimate from distance must not offer one either.
    for (const t of inside) best[t.from]!.delete(t.to);
    for (const t of yield* findingStationTransfers(feed, walk, station, true)) {
      best[t.from]!.set(t.to, t.seconds);
      if (t.street) street[t.from]!.add(t.to);
    }
  } else {
    for (const t of inside) {
      best[t.from]!.set(t.to, t.seconds);
      if (t.street) street[t.from]!.add(t.to);
    }
  }
  for (const t of feed.transfers) {
    if (t.from === t.to) continue;
    best[t.from]!.set(t.to, t.seconds);
    street[t.from]!.delete(t.to); // the feed's time is for its own way, which we don't know
  }
  // A stop with no step-free access can't be walked to or from either.
  const reachable = (stop: number) => !stepFree || feed.stops[stop]!.wheelchair !== 2;
  const footpaths: Footpath[][] = [];
  for (const [from, m] of best.entries()) {
    if (from % PIECE === 0) yield;
    footpaths.push(
      reachable(from)
        ? [...m]
            .filter(([to]) => reachable(to))
            .map(([to, seconds]): Footpath => (street[from]!.has(to) ? { to, seconds, street: true } : { to, seconds }))
            .sort((a, b) => a.seconds - b.seconds)
        : [],
    );
  }
  return footpaths;
}

/** The walk from one place to another, in seconds, if one can walk all the way (else Infinity). */
export function directWalk(tt: Timetable, from: readonly number[], to: readonly number[]): number {
  let best = Infinity;
  for (const s of from) for (const path of tt.footpaths[s]!) if (to.includes(path.to)) best = Math.min(best, path.seconds);
  return best;
}

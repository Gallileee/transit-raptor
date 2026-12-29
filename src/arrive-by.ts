/**
 * Searches by arrival time: "at the airport by 09:00, when do I leave?"
 *
 * The same RAPTOR (raptor.ts), on the timetable *mirrored in time*: a time t becomes -t, every
 * trip runs its stops backwards and every footpath turns round. The earliest arrival from the
 * destination there is the latest departure to the destination here, and a window of departures
 * is a window of arrivals. (docs/plans/2026-12-22-arrive-by.md says why, and what else could do.)
 *
 * The mirrored search only says when to leave. What to take then is an ordinary search from that
 * moment: the mirror boards the last vehicle that still works at every change, the ordinary
 * search the first, which leaves the most time for the next change.
 */
import { finish, type InPieces } from "./pieces.js";
import { type Journey, once, planning, profiling, type Query } from "./raptor.js";
import { type Reached, type ReachQuery, reaching } from "./reach.js";
import type { Footpath, Pattern, Timetable } from "./timetable.js";

export interface ArriveQuery extends Omit<Query, "departAt" | "window"> {
  /** Be there by this time: seconds after midnight of the timetable's date. */
  readonly arriveBy: number;
  /** Consider arrivals up to this many seconds before arriveBy; with 0, leave as late as possible. */
  readonly window: number;
}

/**
 * For each number of transfers, the journey that leaves last and is there in time, if it leaves
 * later than every journey with fewer; or, with `list`, every journey worth taking that arrives
 * in the window, by departure.
 */
export function arriveBy(tt: Timetable, query: ArriveQuery, list = false): Journey[] {
  return finish(arrivingBy(tt, query, list));
}

export function* arrivingBy(tt: Timetable, query: ArriveQuery, list = false): InPieces<Journey[]> {
  const { from, to, arriveBy: by, ...rest } = query;
  const back: Query = { ...rest, from: to, to: from, departAt: -by };
  const found = yield* (list ? profiling : planning)(yield* mirroring(tt), back);
  const journeys: Journey[] = [];
  for (const { arrival, transfers } of found) {
    // One journey per number of transfers, each arriving before the one before it.
    journeys.push(...once(tt, { ...rest, from, to, departAt: -arrival, maxTransfers: transfers }, (all) => all.slice(-1)));
    yield;
  }
  return list ? journeys.sort((a, b) => a.departure - b.departure || a.arrival - b.arrival) : journeys;
}

export interface ReachByQuery extends Omit<ReachQuery, "from" | "departAt"> {
  /** Stops one may end at. */
  readonly to: readonly number[];
  /** Be there by each of `minutes` minutes up to this one: seconds after midnight of the timetable's date. */
  readonly by: number;
}

/** From where one gets there: the time from leaving each stop until the deadline (reach.ts, run backwards). */
export function reachBy(tt: Timetable, query: ReachByQuery): Reached[] {
  return finish(reachingBy(tt, query));
}

export function* reachingBy(tt: Timetable, query: ReachByQuery): InPieces<Reached[]> {
  const { to, by, ...rest } = query;
  return yield* reaching(yield* mirroring(tt), { ...rest, from: to, departAt: -by });
}

const mirrors = new WeakMap<Timetable, Timetable>();

/** The timetable run backwards: built on first use, kept as long as the timetable is. */
export function* mirroring(tt: Timetable): InPieces<Timetable> {
  let mirror = mirrors.get(tt);
  if (!mirror) {
    const built = yield* buildMirror(tt);
    mirror = mirrors.get(tt) ?? built; // another search's, if it was quicker
    mirrors.set(tt, mirror);
  }
  return mirror;
}

function* buildMirror(tt: Timetable): InPieces<Timetable> {
  const footpaths: Footpath[][] = tt.footpaths.map(() => []);
  for (const [from, paths] of tt.footpaths.entries()) {
    if (from % 1000 === 0) yield;
    for (const path of paths) footpaths[path.to]!.push({ ...path, to: from });
  }
  const patterns: Pattern[] = [];
  for (const p of tt.patterns) {
    if (p.index % 500 === 0) yield;
    patterns.push(mirrorPattern(p));
  }
  return {
    ...tt,
    patterns,
    stopPatterns: tt.stopPatterns.map((entries) =>
      entries.map(({ pattern, position }) => ({ pattern, position: tt.patterns[pattern]!.stops.length - 1 - position })),
    ),
    footpaths,
  };
}

/**
 * The whole array of times turned round and negated: the last trip's last departure becomes the
 * first trip's first arrival. Trips that don't overtake each other don't backwards either.
 */
function mirrorPattern(p: Pattern): Pattern {
  return {
    ...p,
    stops: p.stops.toReversed(),
    canBoard: p.canAlight.toReversed(),
    canAlight: p.canBoard.toReversed(),
    trips: p.trips.toReversed(),
    times: p.times.toReversed().map((t) => -t),
  };
}

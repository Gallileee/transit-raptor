/**
 * The journeys before and after the ones an answer shows ("Earlier", "Later").
 *
 * Both kinds of answer show a part of the same thing, the profile of the whole day: every journey
 * no other beats in departure, arrival and changes at once (raptor.ts). A list shows a stretch of
 * it, the short answer a few of its journeys. So it is continued by walking the profile outwards.
 *
 * Not by a range search over hour after hour: from a hub, an hour has hundreds of departures to
 * search from, and to a village the next journey may be many hours away. Instead each journey
 * is found from the last. For at most k changes, the profile is a chain in which a later
 * departure arrives later. So its first journey from a time on is the one with the earliest
 * arrival (an ordinary search), leaving as late as still gets there by then (a search on the
 * mirrored timetable, arrive-by.ts); and the one before it is the last to arrive any earlier. The
 * next journey of the profile is the nearest over all k.
 *
 * Where one can walk all the way, a journey is worth taking only if it is faster than that. An
 * ordinary search compares it with a walk that sets off when the search starts, not when the
 * journey leaves, so it can't tell what the next one is. There the range search does the work: it
 * starts at every departure, and is quick, as nothing further away than the walk matters.
 *
 * All of it in pieces: the generators yield undefined between searches, for the caller to pause.
 */
import { mirroring } from "./arrive-by.js";
import { type Journey, once, profiling, type Query, Search, withoutDetours } from "./raptor.js";
import { DAY } from "./time.js";
import { directWalk, type Timetable } from "./timetable.js";

/** The search to continue, without its time. */
export type Endpoints = Omit<Query, "departAt" | "window">;

/** One search, not a range, for when the best journeys leave and arrive, one per number of changes: which ones they are, `once` says. */
function searchFrom(tt: Timetable, query: Endpoints, departAt: number): Journey[] {
  const search = new Search(tt, { ...query, departAt });
  const journeys = search.run(departAt);
  search.release();
  return journeys;
}

/** For each k up to maxTransfers, the earliest arrival with at most k changes (Infinity: none). */
function arrivals(query: Endpoints, journeys: Journey[]): number[] {
  const best = Array.from({ length: query.maxTransfers + 1 }, () => Infinity);
  for (const j of journeys) for (let k = j.transfers; k < best.length; k++) best[k] = Math.min(best[k]!, j.arrival);
  return best;
}

/** The latest departure that is there by a time with at most k changes (-Infinity: none), from the timetable `mirrored`. */
function lastDepartures(mirrored: Timetable, query: Endpoints): (by: number, k: number) => number {
  const back = { ...query, from: query.to, to: query.from };
  const known = new Map<number, number[]>();
  return (by, k) => {
    let mirroredArrivals = known.get(by);
    if (!mirroredArrivals) known.set(by, (mirroredArrivals = arrivals(back, searchFrom(mirrored, back, -by))));
    return -mirroredArrivals[k]!;
  };
}

/** The journeys found from their departure; `short`: only those the short answer would show. */
function shownOf(found: Journey[], departure: number, short: boolean): Set<Journey> {
  return new Set(short ? withoutDetours(found, departure) : found);
}

const HOUR = 3600;

/** Every journey worth taking that leaves in [from, until), by departure, where one can also walk. */
function* fasterThanWalking(tt: Timetable, query: Endpoints, from: number, until: number): Generator<undefined, Journey[]> {
  // As far as the walk takes beyond the end: a journey can be beaten by one that leaves after it.
  const window = until - 1 - from + directWalk(tt, query.from, query.to);
  const found = yield* profiling(tt, { ...query, departAt: from, window });
  return found.filter((j) => j.departure < until);
}

/**
 * Every journey worth taking that leaves in [from, until), by departure. `short`: without those the
 * short answer leaves out, as a direct night bus hours after the journeys with a change.
 */
export function* laterJourneys(tt: Timetable, query: Endpoints, from: number, until: number, short: boolean): Generator<Journey | undefined> {
  if (directWalk(tt, query.from, query.to) < Infinity) {
    for (const end = Math.min(until, 3 * DAY); from < end; from += HOUR) {
      yield* yield* fasterThanWalking(tt, query, from, Math.min(from + HOUR, end));
    }
    return;
  }
  const lastDeparture = lastDepartures(yield* mirroring(tt), query);
  while (from < until) {
    yield;
    const firsts = searchFrom(tt, query, from).map((j) => ({ transfers: j.transfers, departure: lastDeparture(j.arrival, j.transfers) }));
    const departure = Math.min(...firsts.map((f) => f.departure));
    if (departure < from || departure >= until) return; // Infinity when there are none
    const leaving = new Set(firsts.filter((f) => f.departure === departure).map((f) => f.transfers));
    yield* once(tt, { ...query, departAt: departure }, (found) => {
      const shown = shownOf(found, departure, short);
      return found.filter((j) => leaving.has(j.transfers) && shown.has(j));
    }).reverse();
    from = departure + 1;
  }
}

/** Arrivals in [from, until). */
export interface Arrivals {
  readonly from: number;
  readonly until: number;
}

/**
 * Every journey worth taking that leaves in [from, until), the last one first. `short`: as above.
 * Those that arrive in `listed` are known already, and passed over (or not, where one can walk).
 */
export function* earlierJourneys(tt: Timetable, query: Endpoints, from: number, until: number, short: boolean, listed?: Arrivals): Generator<Journey | undefined> {
  if (directWalk(tt, query.from, query.to) < Infinity) {
    for (; from < until; until -= HOUR) {
      yield* (yield* fasterThanWalking(tt, query, Math.max(from, until - HOUR), until)).reverse();
    }
    return;
  }
  const lastDeparture = lastDepartures(yield* mirroring(tt), query);
  // What leaves from `until` on; to be worth taking, one that leaves before has to arrive before.
  const isListed = (arrival: number) => listed !== undefined && arrival >= listed.from && arrival < listed.until;
  const before = (arrival: number) => (isListed(arrival - 1) ? listed!.from - 1 : arrival - 1);
  const latest = until + 3 * DAY;
  let best = arrivals(query, searchFrom(tt, query, until));
  for (;;) {
    yield;
    const departure = Math.max(...best.map((arrival, k) => lastDeparture(Math.min(before(arrival), latest), k)));
    if (departure < from || departure >= until) return; // -Infinity when there are none
    until = departure;
    const after = best;
    yield* once(tt, { ...query, departAt: departure }, (found) => {
      const shown = shownOf(found, departure, short);
      best = arrivals(query, found);
      return found.filter((j) => j.arrival < after[j.transfers]! && !isListed(j.arrival) && shown.has(j));
    });
  }
}

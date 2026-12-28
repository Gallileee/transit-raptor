/**
 * How long it takes at the very least to get from each stop to the destination: every hop at its
 * quickest of the day, every walk, and no waiting. A search leaves out what can't be there before the
 * best journey known even so, which is most of the network (as A* does in a graph).
 */
import type { Timetable } from "./timetable.js";
import { arrival, departure } from "./timetable.js";

/** The least seconds to a destination, for each stop; Infinity where there is no way. */
export interface Least {
  /** By any number of vehicles and walks. */
  readonly any: Float64Array;
  /** In one hop or walk, so perhaps without another vehicle: 0 at the destination, Infinity from most stops. */
  readonly one: Float64Array;
  /** For each pattern, the last position of a stop with a finite `one`; -1 without any. */
  readonly closest: Int32Array;
}

/** The hops and walks that lead to each stop (`start[stop]` to `start[stop + 1]`), in whole seconds, rounded down. */
interface Hops {
  readonly start: Int32Array;
  readonly from: Int32Array;
  readonly seconds: Int32Array;
}

const hops = new WeakMap<Timetable, Hops | "none">();
const known = new WeakMap<Timetable, Map<string, Least>>();
/** The destinations kept for each timetable, the ones used last: 320 kB each for Prague's 19,939 stops. */
export const MAX_KNOWN = 16;

/** What says nothing: for a search that is to follow everything there is time for. */
export function leastUnknown(tt: Timetable): Least {
  const none = new Float64Array(tt.feed.stops.length);
  return { any: none, one: none, closest: Int32Array.from(tt.patterns, (p) => p.stops.length - 1) };
}

/**
 * What no journey to the nearest of `targets` can beat. Going one hop on never brings `any` down by
 * more than the hop takes, so once a vehicle is too late for the destination at one stop, it is at
 * all the stops after it. Undefined where a trip of the feed goes back in time: then that isn't so.
 */
export function leastTo(tt: Timetable, targets: readonly number[]): Least | undefined {
  if (hopsOf(tt) === "none") return undefined;
  let kept = known.get(tt);
  if (!kept) known.set(tt, (kept = new Map()));
  const key = targets.join();
  const least = kept.get(key) ?? find(tt, targets, hopsOf(tt) as Hops);
  kept.delete(key); // to the end: a Map keeps the order of insertion, so the first is the one used longest ago
  kept.set(key, least);
  if (kept.size > MAX_KNOWN) kept.delete(kept.keys().next().value!);
  return least;
}

/** Dijkstra from the targets backwards, with a bucket for every 16 seconds in place of a heap. */
function find(tt: Timetable, targets: readonly number[], { start, from, seconds }: Hops): Least {
  const n = tt.feed.stops.length;
  const least = new Float64Array(n).fill(Infinity);
  const one = new Float64Array(n).fill(Infinity);
  const buckets: number[][] = [];
  const reach = (stop: number, t: number) => {
    least[stop] = t;
    (buckets[t >> 4] ??= []).push(stop);
  };
  for (const s of targets) {
    reach(s, 0);
    for (let e = start[s]!; e < start[s + 1]!; e++) one[from[e]!] = Math.min(one[from[e]!]!, seconds[e]!);
  }
  for (const s of targets) one[s] = 0;
  for (let b = 0; b < buckets.length; b++) {
    const bucket = buckets[b] ?? [];
    for (let i = 0; i < bucket.length; i++) { // a short hop adds to the bucket being read
      const stop = bucket[i]!;
      const t = least[stop]!;
      if (t >> 4 !== b) continue; // reached sooner since
      for (let e = start[stop]!; e < start[stop + 1]!; e++) {
        if (t + seconds[e]! < least[from[e]!]!) reach(from[e]!, t + seconds[e]!);
      }
    }
  }
  const closest = new Int32Array(tt.patterns.length).fill(-1);
  one.forEach((seconds, stop) => {
    if (seconds === Infinity) return;
    for (const { pattern, position } of tt.stopPatterns[stop]!) closest[pattern] = Math.max(closest[pattern]!, position);
  });
  return { any: least, one, closest };
}

/** Built once per timetable; "none" where a trip goes back in time. */
function hopsOf(tt: Timetable): Hops | "none" {
  let built = hops.get(tt);
  if (!built) hops.set(tt, (built = buildHops(tt)));
  return built;
}

function buildHops(tt: Timetable): Hops | "none" {
  const quickest = tt.feed.stops.map(() => new Map<number, number>());
  const add = (from: number, to: number, seconds: number) => {
    const into = quickest[to]!;
    if (seconds < (into.get(from) ?? Infinity)) into.set(from, seconds);
  };
  for (const p of tt.patterns) {
    for (let i = 0; i < p.stops.length; i++) {
      let hop = Infinity;
      for (let t = 0; t < p.trips.length; t++) {
        if (departure(p, t, i) < arrival(p, t, i)) return "none";
        if (i > 0) hop = Math.min(hop, arrival(p, t, i) - departure(p, t, i - 1));
      }
      if (hop < 0) return "none";
      if (i > 0) add(p.stops[i - 1]!, p.stops[i]!, hop);
    }
  }
  for (const [stop, paths] of tt.footpaths.entries()) for (const { to, seconds } of paths) add(stop, to, seconds);

  const start = new Int32Array(quickest.length + 1);
  quickest.forEach((into, stop) => (start[stop + 1] = start[stop]! + into.size));
  const from = new Int32Array(start.at(-1)!);
  const seconds = new Int32Array(start.at(-1)!);
  let at = 0;
  for (const into of quickest) {
    for (const [stop, least] of into) {
      from[at] = stop;
      seconds[at++] = Math.floor(least);
    }
  }
  return { start, from, seconds };
}

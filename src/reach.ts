/**
 * How far one gets: the time to every stop from one place, for setting off at any minute of a window.
 *
 * It is RAPTOR (see raptor.ts) without a destination. What a search for one destination prunes with is
 * missing, so the only bound is the longest time asked about; and as nobody travels to all those
 * stops, no way back is kept, only when one is there. As in rRAPTOR the minutes are searched from the last
 * to the first with the labels kept: setting off earlier only counts where one is there earlier.
 *
 * The times are from setting off, so waiting counts. Setting off at one certain minute makes a place
 * look near when its bus leaves just then, and far when it has just left; over an hour's minutes the
 * `typical` time says how far it is.
 */
import { finish, type InPieces } from "./pieces.js";
import { earliestTrip } from "./raptor.js";
import { arrival, departure, type Timetable } from "./timetable.js";

export interface ReachQuery {
  /** Stops one may start at. */
  readonly from: readonly number[];
  /** Seconds after midnight of the timetable's date. */
  readonly departAt: number;
  /** Setting off at each of this many minutes from departAt on; 0 is departAt alone, as is 1. */
  readonly minutes: number;
  /** The longest time looked at, in seconds. */
  readonly within: number;
  readonly maxTransfers: number;
}

/** Seconds from setting off to being at a stop, over the minutes one may set off at. */
export interface Reached {
  readonly stop: number;
  readonly best: number;
  /** At least half of the minutes take no longer. */
  readonly typical: number;
  /** Null when one of the minutes takes longer than `within`. */
  readonly worst: number | null;
}

export function reach(tt: Timetable, query: ReachQuery): Reached[] {
  return finish(reaching(tt, query));
}

const NEVER = 0x3fffffff;

/** Every stop reached within the time from at least half of the minutes, by stop number. */
export function* reaching(tt: Timetable, query: ReachQuery): InPieces<Reached[]> {
  const n = tt.feed.stops.length;
  const runs = Math.max(1, query.minutes);
  const labels = new Labels(tt, query);
  // One row of times per stop, given out as stops are first reached.
  const row = new Int32Array(n).fill(-1);
  const reached: number[] = [];
  let times = new Uint16Array(runs * 1024);
  for (let run = runs - 1; run >= 0; run--) {
    const at = query.departAt + 60 * run;
    labels.run(at);
    for (const stop of labels.fresh()) {
      row[stop] = reached.length;
      reached.push(stop);
      if (reached.length * runs > times.length) {
        const more = new Uint16Array(times.length * 2);
        more.set(times);
        times = more;
      }
      times.fill(TOO_LONG, row[stop]! * runs, reached.length * runs); // the later minutes didn't get there
    }
    for (const [r, stop] of reached.entries()) {
      const time = labels.there(stop) - at;
      times[r * runs + run] = time <= query.within ? time : TOO_LONG;
    }
    yield;
  }
  const found: Reached[] = [];
  const middle = Math.ceil(runs / 2) - 1;
  for (const [r, stop] of reached.entries()) {
    if (r % 1000 === 999) yield;
    const sorted = times.subarray(r * runs, (r + 1) * runs).sort();
    if (sorted[middle] === TOO_LONG) continue;
    const worst = sorted[runs - 1]!;
    found.push({ stop, best: sorted[0]!, typical: sorted[middle]!, worst: worst === TOO_LONG ? null : worst });
  }
  return found.sort((a, b) => a.stop - b.stop);
}

/** The longest `within`: a time is kept in 16 bits. */
export const LONGEST = 0xfffe;
const TOO_LONG = 0xffff;

/** When one is at each stop with so many vehicles at most, kept from run to run. */
class Labels {
  /** By round: the earliest at the stop, and the earliest by vehicle (where a walk can start). */
  private readonly at: Int32Array[];
  private readonly ridden: Int32Array[];
  /** The stops the round before got to earlier than any run, and those this one does; `mark` has the round's number. */
  private before: number[] = [];
  private marked: number[] = [];
  private readonly mark: Uint32Array;
  private marking = 0;
  private readonly improved = new Set<number>();
  private readonly known: Uint8Array;
  private readonly queueFrom: Int32Array;
  private readonly queueLast: Int32Array;

  constructor(
    private readonly tt: Timetable,
    private readonly query: ReachQuery,
  ) {
    const n = tt.feed.stops.length;
    const rounds = Array.from({ length: query.maxTransfers + 2 });
    this.at = rounds.map(() => new Int32Array(n).fill(NEVER));
    this.ridden = rounds.map(() => new Int32Array(n).fill(NEVER));
    this.mark = new Uint32Array(n);
    this.known = new Uint8Array(n);
    this.queueFrom = new Int32Array(tt.patterns.length).fill(-1);
    this.queueLast = new Int32Array(tt.patterns.length);
  }

  there(stop: number): number {
    return this.at.at(-1)![stop]!;
  }

  /** The stops the last run was the first to get to. */
  *fresh(): Generator<number> {
    for (const stop of this.improved) {
      if (this.known[stop] || this.there(stop) === NEVER) continue;
      this.known[stop] = 1;
      yield stop;
    }
  }

  run(departAt: number): void {
    const { tt, at, ridden, improved, queueFrom, queueLast } = this;
    const limit = departAt + this.query.within;
    improved.clear();
    this.nextMarks();
    const start = at[0]!;
    for (const stop of this.query.from) this.arrive(start, stop, departAt, limit);
    for (const stop of this.query.from) {
      for (const walk of tt.footpaths[stop]!) this.arrive(start, walk.to, departAt + walk.seconds, limit);
    }

    for (let k = 1; k < at.length; k++) {
      const previous = at[k - 1]!;
      const current = at[k]!;
      const byVehicle = ridden[k]!;
      this.passOn(k);
      this.nextMarks();
      const { before, mark, marking } = this;

      const queue: number[] = [];
      for (const stop of before) {
        for (const { pattern: p, position } of tt.stopPatterns[stop]!) {
          const first = queueFrom[p]!;
          if (first < 0) queue.push(p);
          if (first < 0 || position < first) queueFrom[p] = position;
          if (first < 0 || position > queueLast[p]!) queueLast[p] = position;
        }
      }

      const got: number[] = [];
      for (const p of queue) {
        const pattern = tt.patterns[p]!;
        const { stops, canAlight, canBoard } = pattern;
        const last = queueLast[p]!;
        let trip = -1;
        for (let i = queueFrom[p]!; i < stops.length && (trip >= 0 || i <= last); i++) {
          const stop = stops[i]!;
          if (trip >= 0 && canAlight[i]) {
            const time = arrival(pattern, trip, i);
            if (time < byVehicle[stop]! && time <= limit) {
              byVehicle[stop] = time;
              got.push(stop);
              this.arrive(current, stop, time, limit);
            }
          }
          // Only at a stop the round before got to earlier (this one may have since, too): from any other
          // stop its trip was taken before.
          if (i > last || !canBoard[i] || (mark[stop] !== marking - 1 && mark[stop] !== marking)) continue;
          const ready = previous[stop]!;
          if (ready <= limit && (trip < 0 || (trip > 0 && ready <= departure(pattern, trip - 1, i)))) {
            const earlier = earliestTrip(tt, p, i, ready);
            if (earlier >= 0 && (trip < 0 || earlier < trip)) trip = earlier;
          }
        }
        queueFrom[p] = -1;
      }

      // On foot from where a vehicle got to, from when it got there (one walk, not a chain of them).
      for (const stop of got) {
        improved.add(stop);
        for (const walk of tt.footpaths[stop]!) this.arrive(current, walk.to, byVehicle[stop]! + walk.seconds, limit);
      }
    }
  }

  private arrive(round: Int32Array, stop: number, time: number, limit: number): void {
    if (time >= round[stop]! || time > limit) return;
    round[stop] = time;
    this.improved.add(stop);
    if (this.mark[stop] === this.marking) return;
    this.mark[stop] = this.marking;
    this.marked.push(stop);
  }

  private nextMarks(): void {
    [this.before, this.marked] = [this.marked, []];
    this.marking++;
  }

  /** With one vehicle more one is never later: only what this run improved can have changed. */
  private passOn(k: number): void {
    for (const labels of [this.at, this.ridden]) {
      const [previous, current] = [labels[k - 1]!, labels[k]!];
      for (const stop of this.improved) if (previous[stop]! < current[stop]!) current[stop] = previous[stop]!;
    }
  }
}

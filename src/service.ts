/**
 * Planning as a service: the timetable of a date is loaded once and reused, and journeys are
 * turned into plain JSON (names, times, colours, coordinates) for the web page.
 */
import { type Arrivals, earlierJourneys, laterJourneys } from "./around.js";
import { Admission } from "./admission.js";
import { arrivingBy, reachingBy } from "./arrive-by.js";
import { fingerprint, type OpenedFeed, openFeed } from "./cache.js";
import { type Access, type CompiledFeed, coveredDates, cuttingFeed, type Feed, prevId } from "./gtfs.js";
import type { InPieces } from "./pieces.js";
import { earliestTrip, type Journey, type Leg, plan, planning, profiling } from "./raptor.js";
import { reaching } from "./reach.js";
import { type LiveDeparture, type LiveQuery, liveKey, RateLimitedError, type Realtime, RealtimeError } from "./realtime.js";
import { cut, type LatLon, type Shapes } from "./shapes.js";
import { StopIndex, type StopMatch } from "./stops.js";
import {
  addDays,
  clockChangeBetween,
  clockFor,
  clockSeconds,
  dateIn,
  deadline,
  formatDate,
  instantOf,
  localZone,
  minutesBetween,
  parseClock,
  parseDate,
  type ClockChange,
  type ServiceDate,
  serviceDayLength,
  serviceDayStart,
  serviceSeconds,
  wallClock,
} from "./time.js";
import { buildingTimetable, DEFAULT_WALK, departure as departureAt, directWalk, findingFootpaths, type Footpath, type Timetable, viaStreet } from "./timetable.js";

/** Something the caller got wrong (an unknown stop, a malformed time): HTTP 400, not 500. */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly suggestions: string[] = [],
  ) {
    super(message);
  }
}

export interface Loaded {
  readonly feed: Feed;
  readonly timetable: Timetable;
  /** Built on first use and then kept with the date. */
  readonly stepFreeTimetable: () => Promise<Timetable>;
  readonly index: StopIndex;
  readonly tripById: Map<string, Feed["trips"][number]>;
  /** Street geometry; shared by all dates (shapes don't change from day to day). */
  readonly shapes: Shapes;
  /** Which timetable this is: the same for every date loaded from one feed. */
  readonly info: FeedInfo;
  /**
   * A time of this date's timetable as the feed's clocks read it ("08:05", "00:10 (+1)"): every
   * time in an answer goes through it, so the nights the clocks change show the clock's hour.
   */
  readonly clock: (seconds: number) => string;
  /** The clock change between two times of this date's timetable, if there is one. */
  readonly clockChange: (from: number, to: number) => ClockChange | undefined;
}

/** The timetable in use, for the page: the dates it covers and when the server loaded it. */
export interface FeedInfo {
  /**
   * The dates it covers, YYYY-MM-DD: feed_info.txt's feed_start_date and feed_end_date, or the
   * first and last date with service when it doesn't say. Empty when neither is known.
   */
  firstDate: string;
  lastDate: string;
  /** When this server loaded the feed (ISO 8601, UTC); a reload changes it. */
  loadedAt: string;
  /**
   * The zone the timetable's dates and times are in ("Europe/Prague"): agency.txt's, or this
   * server's when the feed doesn't say. "Today" and "now" are taken in it.
   */
  timeZone: string;
}

/** The zone a feed's times are in: its own, else this machine's. */
function zoneOf(opened: OpenedFeed): string {
  return opened.compiled.timeZone ?? localZone();
}

/**
 * What every date of a feed has in common, made with the first date that needs it: more than half
 * of the work of a date, for Prague.
 */
interface Shared {
  index?: StopIndex;
  footpaths?: Footpath[][];
  stepFreeFootpaths?: Footpath[][];
}

const shared = new WeakMap<CompiledFeed, Shared>();

function sharedOf(compiled: CompiledFeed): Shared {
  let known = shared.get(compiled);
  if (!known) shared.set(compiled, (known = {}));
  return known;
}

/** One FeedInfo per opened feed, made when the first date is loaded from it. */
const infos = new WeakMap<OpenedFeed, FeedInfo>();

function feedInfo(opened: OpenedFeed, now: Date): FeedInfo {
  let info = infos.get(opened);
  if (!info) {
    const range = coveredDates(opened.compiled);
    info = {
      firstDate: range ? formatDate(range.first) : "",
      lastDate: range ? formatDate(range.last) : "",
      loadedAt: now.toISOString(),
      timeZone: zoneOf(opened),
    };
    infos.set(opened, info);
  }
  return info;
}

const MODES: Record<number, string> = {
  0: "tram",
  1: "metro",
  2: "train",
  3: "bus",
  4: "ferry",
  5: "cable car",
  6: "aerial lift",
  7: "funicular",
  11: "trolleybus",
  12: "monorail",
};

export interface StopJson {
  name: string;
  platform: string;
  lat: number;
  lon: number;
}

export interface PassedStop extends StopJson {
  arrival: string;
}

export type LegJson =
  | {
      kind: "ride";
      mode: string;
      line: string;
      color: string;
      textColor: string;
      headsign: string;
      from: StopJson;
      to: StopJson;
      departure: string;
      arrival: string;
      stops: number;
      /**
       * Step-free: "yes" when the vehicle and both stops are marked accessible, "no" when one of
       * them is marked not accessible, "unknown" otherwise (most street stops in PID).
       */
      access: "yes" | "no" | "unknown";
      /**
       * The line to draw: along the street from shapes.txt when the trip has a shape that fits
       * its stops ("shape": true), otherwise straight between the stops passed.
       */
      path: LatLon[];
      shape: boolean;
      /**
       * The stops between getting on and off where the vehicle stops, with its arrival time,
       * for dots on the map. Stops it only passes (no pickup and no drop-off) aren't listed.
       */
      passed: PassedStop[];
      /**
       * Live, for a ride leaving within the next hour: seconds late where one gets on (never
       * negative), or null when not known.
       */
      delay: number | null;
      canceled: boolean;
      /**
       * Live: the vehicle before is late enough that this one may leave first (its delay, taken
       * to last to where one gets off, eats the time the change allows).
       */
      changeAtRisk: boolean;
    }
  | {
      kind: "walk";
      from: StopJson;
      to: StopJson;
      departure: string;
      arrival: string;
      minutes: number;
      path: [number, number][];
      /**
       * A change inside a station that goes out to the street and back in through another
       * entrance: in a step-free search at Muzeum, the lifts from A and from C only reach the street.
       */
      street: boolean;
    };

export interface JourneyJson {
  departure: string;
  arrival: string;
  minutes: number;
  transfers: number;
  /**
   * The clocks change during the journey (two nights a year): "03:00" becomes "02:00" in
   * October, so it can arrive at an earlier hour than it leaves. Otherwise null.
   */
  clockChange: { before: string; after: string; minutes: number } | null;
  legs: LegJson[];
  /** Live, only when a change is at risk: how to go on if it is missed. */
  fallback?: FallbackJson;
}

/**
 * Live, when a ride is cancelled or the change to it is at risk: the journey on without it, to
 * the same destination, with no trip live data say is cancelled.
 */
export interface FallbackJson {
  /** The index in `legs` of that ride (the first one, if several are). */
  leg: number;
  /** "canceled": the ride won't run; "late": the vehicle before may arrive after it leaves. */
  reason: "canceled" | "late";
  /**
   * Where the search starts: where one gets off the ride before, or, for a cancelled first
   * ride, the place searched from (any of its stops; `platform` is then empty)...
   */
  from: StopJson;
  /** ...and when: that ride's arrival with its delay (or the journey's departure). */
  at: string;
  /** The journey that arrives first from there, or null when there is none (the last one gone). */
  journey: JourneyJson | null;
  /** How many minutes later than planned it arrives, or null without a journey. */
  later: number | null;
}

/** A journey of an answer. */
export interface PlannedJourneyJson extends JourneyJson {
  /**
   * It can't be caught any more: the minute it leaves in is over (with its first vehicle's live
   * delay, if known), as of this answer. Without live data that is by the timetable.
   */
  left: boolean;
  /** The instant from which it has left (ISO 8601, UTC), as far as known now: a page left open asks again then. */
  leftAt: string;
  /** One of the journeys `earlier` or `later` added, or null for the ones the search itself found. */
  added: Side | null;
  /** It arrives after the time to be there by: only an added one can. */
  missesDeadline: boolean;
}

export type Side = "earlier" | "later";

/** Why a side of the list goes no further. */
export interface EndJson {
  /**
   * "timetable": the timetable covers no date beyond `date`. "day": looked to the end (or the
   * start) of `date`, the day next to the one searched. "steps": the most steps were taken.
   * "time": the search was stopped after LOOK_FOR of work; there may be more.
   */
  reason: "timetable" | "day" | "steps" | "time";
  date: string;
}

export interface PlanRequest {
  from: string;
  to: string;
  date?: string | undefined;
  time?: string | undefined;
  /** `time` is when to be there, not when to leave; the window is then of arrivals before it. */
  arriveBy?: boolean | undefined;
  /** Minutes. */
  window?: number | undefined;
  maxTransfers?: number | undefined;
  list?: boolean | undefined;
  /** Only journeys usable with a wheelchair (no stairs, escalators or inaccessible vehicles). */
  stepFree?: boolean | undefined;
  /**
   * Steps of (at least) STEP journeys to add before and after the ones the search finds (0-MAX_STEPS each):
   * the ones worth taking that leave next, into the service day before or after if need be. The
   * short answer's journeys can lie apart: those between them that it left out are added too.
   */
  earlier?: number | undefined;
  later?: number | undefined;
}

export interface PlanResponse {
  from: string;
  to: string;
  /** The service day the times are of: for a deadline shortly after midnight, the day before the one asked. */
  date: string;
  time: string;
  /** Whether `time` is when to be there (as asked) rather than when to leave. */
  arriveBy: boolean;
  stepFree: boolean;
  /**
   * When one can walk all the way, how long that takes; `journeys` are then only those that are
   * faster than setting off on foot when they leave. Otherwise null.
   */
  walk: { minutes: number } | null;
  /** With `earlier` or `later`, all of them by departure. */
  journeys: PlannedJourneyJson[];
  /** Null while another step of `earlier` or `later` may add journeys, else why none will. */
  ends: Record<Side, EndJson | null>;
  /** Live delays on the rides of the next hour: as for departure boards. */
  live: "on" | "off" | "error" | "limited";
  /** This server's clock (ISO 8601, UTC): what `left` is as of, and what to compare `leftAt` with. */
  answeredAt: string;
  /**
   * When the delays of these journeys are worth asking for again (ISO 8601, UTC, by the same clock):
   * soon while a ride of the next hour (a cancelled one too) is still to come, else when the first one is within the
   * hour. Null without live data, or when all have gone.
   */
  refreshAt: string | null;
  /**
   * Rides live data said are cancelled, in the journeys first found: the journeys were planned
   * again without them (up to REPLANS times). Empty without live data.
   */
  avoided: AvoidedJson[];
  /** The timetable that answered: after a reload the page sees the new one. */
  feed: FeedInfo;
}

/** A cancelled ride a search went around. */
export interface AvoidedJson {
  mode: string;
  line: string;
  headsign: string;
  from: StopJson;
  departure: string;
}

export interface DeparturesRequest {
  stop: string;
  date?: string | undefined;
  time?: string | undefined;
  /** At most this many departures (default 20, 1-100). */
  limit?: number | undefined;
  /** Only departures within this many minutes (default 120, 1-1440). */
  window?: number | undefined;
}

export interface DepartureJson {
  /** HH:MM; "+1" style suffix after midnight, as in journeys. */
  departure: string;
  /** From the request time to the timetable's time, counted the way a clock shows it. */
  minutes: number;
  /** The same to when it is expected to leave: with the live delay, if there is one. */
  expectedMinutes: number;
  mode: string;
  line: string;
  color: string;
  textColor: string;
  headsign: string;
  /** The platform (stop) it leaves from, as in the feed's platform_code. */
  platform: string;
  /** Vehicle and stop, as for rides: "yes", "no" or "unknown". */
  access: "yes" | "no" | "unknown";
  /** Live: seconds late (never negative), or null when not known (no live data, or no report). */
  delay: number | null;
  /** Live: the trip won't run. */
  canceled: boolean;
  /**
   * The platform came from live data and isn't the timetable's: a train's track, given on the
   * day (`platform` is then that track).
   */
  platformLive: boolean;
}

export interface DeparturesResponse {
  stop: string;
  date: string;
  time: string;
  /**
   * The instant the board is for (ISO 8601, UTC): `date` and `time` in the feed's zone. The page
   * counts "in N min" from it, whatever zone the device is set to.
   */
  at: string;
  departures: DepartureJson[];
  /**
   * The clock change between the board's time and its departures (the last, or a late one
   * looked back at before it), or null: on those two
   * nights a row after the change reads an hour earlier (or later) than its place in the list.
   */
  clockChange: JourneyJson["clockChange"];
  /**
   * Live delays: "on" (asked and answered), "off" (no source configured, or the board isn't for
   * now), "error" (the source didn't answer; the timetable is shown as it is) or "limited"
   * (Golemio rate-limits the key, so it wasn't asked; the timetable is shown until the pause ends).
   */
  live: "on" | "off" | "error" | "limited";
  feed: FeedInfo;
}

/** One of `from` and `to`: how far one gets from a stop, or from where one gets to it by `time`. */
export interface ReachRequest {
  from?: string | undefined;
  to?: string | undefined;
  date?: string | undefined;
  time?: string | undefined;
  /**
   * Setting off at any of this many minutes from `time` on, or with `to`, being there by any of this many up to
   * `time` (default 60, 0-120); 0 is `time` itself.
   */
  window?: number | undefined;
  /** The longest time looked at, in minutes (default 60, 1-120). */
  within?: number | undefined;
  maxTransfers?: number | undefined;
  stepFree?: boolean | undefined;
}

/**
 * A stop (one platform) reached in the time, by the timetable. The times are in seconds from setting off, waiting
 * included; with `to`, from leaving this stop until the time to be there by.
 */
export interface ReachedJson {
  /** The feed's stop_id. */
  id: string;
  name: string;
  lat: number;
  lon: number;
  best: number;
  /** At least half of the window's minutes take no longer. */
  typical: number;
  /** Null when at one of the minutes it takes longer than `within`. */
  worst: number | null;
}

export interface ReachResponse {
  /** The one asked about; the other is null. */
  from: string | null;
  to: string | null;
  /** With `to`, for a time shortly after midnight, the day before the one asked (as in PlanResponse). */
  date: string;
  time: string;
  /** The instant `time` is, ISO 8601: taking seconds off it is right on the nights the clocks change, too. */
  at: string;
  window: number;
  within: number;
  stepFree: boolean;
  stops: ReachedJson[];
  /** How the page goes on from the stops (or to them) on foot: at most so long, so fast as the crow flies (the detour is counted in). */
  walk: { minutes: number; metresPerMinute: number };
  feed: FeedInfo;
}

/** How far from the server's clock a board may be and still get live delays (they are for now). */
const LIVE_WITHIN = 5 * 60;
/**
 * With live delays, a board also looks this far back in the timetable: a late vehicle scheduled
 * before now is still to come. (Golemio keeps 30 minutes of the past.)
 */
const LATE_LOOKBACK = 15 * 60;
/** Rides of a journey get live delays when they leave this soon (vehicles not yet out don't report). */
const JOURNEY_HORIZON = 60 * 60;
/** ...or were due this long ago: a late one can still be caught. (Golemio keeps 30 minutes.) */
const JOURNEY_LOOKBACK = 30 * 60;
/** Delays are worth asking for again after this long (ms), as a departures board does... */
const REFRESH_AFTER = 30_000;
/** ...or after this many times as long as the answer took: a page left open costs little. */
const REFRESH_SHARE = 20;
/**
 * Searches again without the cancelled rides found, at most this many times: each new search
 * may board other trips, asked about in turn (their stops may not have been asked yet).
 */
const REPLANS = 2;

/** How many journeys a step of `earlier` or `later` goes on by, and the most steps each way. */
const STEP = 3;
const MAX_STEPS = 10;
/** At most this many between the ones first found come with them (see around). */
const MAX_BETWEEN = 30;
/** At most this much work on each side (ms), then the answer says it stopped there. */
const LOOK_FOR = 3_000;
/** At most this many requests wait for a date to be free (see admission.ts), then they are refused. */
const MAX_WAITING = 100;

/**
 * Works through a search, or a date's timetable, in slices, and lets the server answer other
 * requests between them: a list of a whole day from a hub takes seconds.
 */
class Slices {
  private static readonly LENGTH = 15;
  private since = performance.now();
  private before = 0;

  /** Once `signal` aborts (the one asking is gone) the work stops at its next pause. */
  constructor(private readonly signal?: AbortSignal) {}

  /** Milliseconds worked so far, without the time others had in between. */
  get worked(): number {
    return this.before + performance.now() - this.since;
  }

  /** Between two pieces of work: lets others go first once the slice is used up. */
  async pause(): Promise<void> {
    if (performance.now() - this.since < Slices.LENGTH) return;
    await this.during(() => new Promise<void>((resolve) => setImmediate(resolve)));
    this.signal?.throwIfAborted();
  }

  /** Waits for something that isn't this search's work. */
  async during<T>(wait: () => Promise<T>): Promise<T> {
    this.before = this.worked;
    try {
      return await wait();
    } finally {
      this.since = performance.now();
    }
  }

  async finish<T>(work: InPieces<T>): Promise<T> {
    for (;;) {
      const { done, value } = work.next();
      if (done) return value;
      await this.pause();
    }
  }
}

/** A service day a search looks at: the one asked about, or the one before or after it. */
interface Day {
  readonly date: ServiceDate;
  /** Its times are shown in terms of the day asked about: "05:10 (+1)". */
  readonly loaded: Loaded;
  readonly timetable: Timetable;
  /** Where it starts, in seconds of the day asked about. */
  readonly offset: number;
  /** Its trips known to be cancelled, not to take; a trip id runs every day, so not shared. */
  readonly skip: Set<string>;
  known: ReadonlyMap<string, LiveDeparture>;
}

interface Found {
  readonly day: Day;
  readonly journey: Journey;
  readonly added: Side | null;
}

const leaves = (f: Found) => f.day.offset + f.journey.departure;
const arrives = (f: Found) => f.day.offset + f.journey.arrival;

/** The same journey to a traveller, whichever day's timetable it was found in. */
const sameTimes = (a: Found, b: Found) =>
  leaves(a) === leaves(b) && arrives(a) === arrives(b) && a.journey.transfers === b.journey.transfers;

const beats = (a: Found, b: Found) =>
  !sameTimes(a, b) && leaves(a) >= leaves(b) && arrives(a) <= arrives(b) && a.journey.transfers <= b.journey.transfers;

/** What `checkForNewFeed` did. */
export type ReloadResult = "unchanged" | "waiting" | "reloaded" | "failed" | "busy";

/**
 * Loads the feed once (from the cache when `cacheDir` is given and the cache is up to date),
 * and the timetables of the most recently used dates from it. `checkForNewFeed` replaces the
 * feed when its files change (a new download), without stopping requests.
 */
export class Planner {
  private readonly cache = new Map<string, Promise<Loaded>>();
  private opened: Promise<OpenedFeed> | undefined;
  /** Fingerprint of the files the feed in use was read from (taken before reading them). */
  private print: string | undefined;
  /** A changed fingerprint seen once: reloaded when the next check sees it unchanged. */
  private pending: string | undefined;
  /** A fingerprint whose files failed to load: not tried again until they change. */
  private failed: string | undefined;
  private reloading = false;
  /** Live delays for departure boards (Golemio with an API key), or none. */
  realtime: Realtime | undefined;
  /** See LOOK_FOR; tests set less. */
  lookFor = LOOK_FOR;
  private liveErrorLogged = 0;
  /** The last timetable asked to be built: see inTurn. */
  private building: Promise<unknown> = Promise.resolve();
  private readonly admission: Admission;

  constructor(
    readonly gtfsDir: string,
    private readonly now: () => Date = () => new Date(),
    private readonly keep = 2,
    private readonly log: (line: string) => void = () => {},
    private readonly cacheDir: string | undefined = undefined,
  ) {
    // One more than are kept, so that a date's last request doesn't hold up all the others.
    this.admission = new Admission(keep + 1, MAX_WAITING, () => this.trim());
  }

  /** The feed for all dates, read once; a failure isn't kept, so the next request retries. */
  private open(): Promise<OpenedFeed> {
    if (!this.opened) {
      const print = fingerprint(this.gtfsDir);
      const opening = openFeed(this.gtfsDir, { cacheDir: this.cacheDir, log: this.log }).then((opened) => {
        this.print = print;
        return opened;
      });
      opening.catch(() => {
        if (this.opened === opening) this.opened = undefined;
      });
      this.opened = opening;
    }
    return this.opened;
  }

  load(date: ServiceDate): Promise<Loaded> {
    const key = formatDate(date);
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key); // re-insert: Map order is the least-recently-used order
      this.cache.set(key, cached);
      return cached;
    }
    const loading = this.open().then((opened) => this.inTurn((slices) => this.build(opened, date, slices)));
    loading.catch(() => {
      if (this.cache.get(key) === loading) this.cache.delete(key); // don't cache a failure
    });
    this.cache.set(key, loading);
    this.trim(key);
    return loading;
  }

  /**
   * Lets go of the dates used longest ago, down to `keep`. Not of one in use (nor of `latest`): it
   * would stay in memory anyway, and be built once more for the next request.
   */
  private trim(latest?: string): void {
    for (const key of [...this.cache.keys()]) {
      if (this.cache.size <= this.keep) return;
      if (key !== latest && !this.admission.inUse(key)) this.cache.delete(key);
    }
  }

  /** One date's timetable, a slice at a time. */
  private async build(opened: OpenedFeed, date: ServiceDate, slices: Slices): Promise<Loaded> {
    const { compiled, shapes } = opened;
    const common = sharedOf(compiled);
    const feed = await slices.finish(cuttingFeed(compiled, date));
    common.footpaths ??= await slices.finish(findingFootpaths(feed));
    const timetable = await slices.finish(buildingTimetable(feed, { footpaths: common.footpaths }));
    common.index ??= new StopIndex(feed.stops);
    await slices.pause();
    let stepFree: Promise<Timetable> | undefined;
    const buildStepFree = async (own: Slices) => {
      common.stepFreeFootpaths ??= await own.finish(findingFootpaths(feed, { stepFree: true }));
      return own.finish(buildingTimetable(feed, { stepFree: true, footpaths: common.stepFreeFootpaths }));
    };
    return {
      feed,
      timetable,
      stepFreeTimetable: () => (stepFree ??= this.inTurn(buildStepFree)),
      index: common.index,
      tripById: new Map(feed.trips.map((t) => [t.id, t])),
      shapes,
      info: feedInfo(opened, this.now()),
      clock: clockFor(date, zoneOf(opened)),
      clockChange: (from: number, to: number) => clockChangeBetween(date, from, to, zoneOf(opened)),
    };
  }

  /**
   * Builds one timetable at a time: several at once would each be slowed down by the others.
   * How many are asked for at once is up to `admission`.
   */
  private inTurn<T>(build: (slices: Slices) => Promise<T>): Promise<T> {
    const turn = this.building.then(() => build(new Slices()));
    const done = () => {}; // the one asking hears of a failure, not the next in turn
    this.building = turn.then(done, done);
    return turn;
  }

  /**
   * Look at the feed's files and load them again if they changed. Meant to be called every
   * few minutes. A download replaces the files one by one, so a change is only acted on when
   * the next check finds the files as they were: then they are read in the background, and
   * swapped in once today's timetable is ready. Until then, and if reading fails, requests are
   * answered from the feed in use.
   */
  async checkForNewFeed(): Promise<ReloadResult> {
    if (this.print === undefined || this.reloading) return this.reloading ? "busy" : "unchanged";
    const now = fingerprint(this.gtfsDir);
    if (now === this.print) {
      this.pending = undefined;
      return "unchanged";
    }
    if (now === this.failed) return "failed";
    if (now !== this.pending) {
      this.pending = now;
      this.log("feed: files changed; loading them once they stop changing");
      return "waiting";
    }
    this.pending = undefined;
    this.reloading = true;
    const started = performance.now();
    try {
      const opened = await openFeed(this.gtfsDir, { cacheDir: this.cacheDir, log: this.log });
      if (fingerprint(this.gtfsDir) !== now) {
        this.log("feed: files changed again while loading; trying again later");
        return "waiting";
      }
      const fresh = new Planner(this.gtfsDir, this.now, this.keep, this.log);
      fresh.opened = Promise.resolve(opened);
      const today = fresh.today(zoneOf(opened));
      const loaded = await fresh.load(today); // ready before anyone uses it
      this.opened = fresh.opened;
      this.print = now;
      this.failed = undefined;
      this.cache.clear();
      this.cache.set(formatDate(today), Promise.resolve(loaded));
      this.log(`feed: reloaded in ${Math.round(performance.now() - started)} ms`);
      return "reloaded";
    } catch (e) {
      this.failed = now;
      this.log(`feed: not reloaded (${e instanceof Error ? e.message : String(e)}); still using the previous one`);
      return "failed";
    } finally {
      this.reloading = false;
    }
  }

  /** Today's date in `zone` (the feed's; see zone()). */
  today(zone: string): ServiceDate {
    return dateIn(this.now(), zone);
  }

  /** The zone the feed's times are in (opening the feed if no request has yet). */
  async zone(): Promise<string> {
    return zoneOf(await this.open());
  }

  /**
   * The date and time a request asks about: the ones it gives, else today and now in the
   * feed's zone. "Now" is in the timetable's terms (seconds of today's service day, to the
   * minute), so on a daylight-saving day it differs from the clock before the change.
   */
  private async when(date: string | undefined, time: string | undefined, arriveBy = false): Promise<{ date: ServiceDate; at: number; zone: string }> {
    const asked = date ? parseDate(date) : undefined; // a bad date or time before the feed's errors
    const clock = time ? parseClock(time) : undefined;
    const zone = await this.zone();
    const today = this.today(zone);
    const day = asked ?? today;
    // A time asked for is read off the clock (on the nights it changes, not the timetable's hour).
    if (clock !== undefined) return { ...(arriveBy ? deadline(day, clock, zone) : { date: day, at: clockSeconds(day, clock, zone) }), zone };
    const now = serviceSeconds(this.now(), today, zone);
    return { date: day, at: now - (now % 60), zone };
  }

  /** The timetable in use (opening the feed if no request has yet). */
  async feed(): Promise<FeedInfo> {
    return feedInfo(await this.open(), this.now());
  }

  /** Stop names for an autocomplete box. */
  async stops(text: string, date?: string): Promise<string[]> {
    if (date) parseDate(date); // the names are the same every day; a bad date is still an error
    const { compiled } = await this.open();
    const index = (sharedOf(compiled).index ??= new StopIndex(compiled.stops));
    const match = index.find(text, 10);
    return match.kind === "found" ? [match.name] : match.kind === "ambiguous" ? match.names : match.suggestions;
  }

  /**
   * The next departures from every platform of a stop, from the timetable: one line per trip
   * that lets passengers on there and goes on (a trip ending there is an arrival, not listed).
   */
  async departures(request: DeparturesRequest, signal?: AbortSignal): Promise<DeparturesResponse> {
    const { date, at: from, zone } = await this.when(request.date, request.time);
    const limit = request.limit ?? 20;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RequestError("limit must be a whole number from 1 to 100");
    const window = request.window ?? 120;
    if (!Number.isInteger(window) || window < 1 || window > 24 * 60) {
      throw new RequestError("window must be a whole number of minutes from 1 to 1440");
    }
    return this.admission.using([formatDate(date)], signal, () => this.board(request, { date, from, zone, limit, window }));
  }

  private async board(
    request: DeparturesRequest,
    { date, from, zone, limit, window }: { date: ServiceDate; from: number; zone: string; limit: number; window: number },
  ): Promise<DeparturesResponse> {
    const loaded = await this.load(date);
    const stop = resolve(loaded.index, request.stop, "stop");
    const { feed, timetable } = loaded;
    const until = from + window * 60;
    const live = this.liveWanted(date, from, zone);
    const start = live ? from - LATE_LOOKBACK : from;
    const found: {
      at: number;
      key: string;
      json: Omit<DepartureJson, "minutes" | "expectedMinutes" | "delay" | "canceled" | "platformLive">;
    }[] = [];
    for (const s of stop.stops) {
      for (const { pattern: p, position } of timetable.stopPatterns[s]!) {
        const pattern = timetable.patterns[p]!;
        if (position === pattern.stops.length - 1 || !pattern.canBoard[position]) continue;
        const route = feed.routes.get(pattern.routeId);
        const first = earliestTrip(timetable, p, position, start);
        // Trips of a pattern don't overtake each other, so their departures here are in order.
        const most = limit + (start < from ? 30 : 0); // room for the ones looked back at
        for (let t = first; t >= 0 && t < pattern.trips.length && t < first + most; t++) {
          const at = departureAt(pattern, t, position);
          if (at > until) break;
          const trip = pattern.trips[t]!;
          found.push({
            at,
            key: liveKey(trip.id, feed.stops[s]!.id),
            json: {
              departure: loaded.clock(at),
              mode: route ? (MODES[route.type] ?? "line") : "line",
              line: route?.shortName || route?.longName || pattern.routeId,
              color: route?.color ?? "",
              textColor: route?.textColor ?? "",
              headsign: trip.headsign,
              platform: feed.stops[s]!.platform,
              access: combinedAccess([trip.wheelchair, feed.stops[s]!.wheelchair]),
            },
          });
        }
      }
    }
    const { known, state } = live
      ? await this.liveFor(this.realtime!, loaded, from, zone, window, limit, stop.stops.map((s) => feed.stops[s]!.id))
      : { known: new Map<string, LiveDeparture>(), state: "off" as const };
    const departures = found
      .map(({ at, key, json }) => {
        const info = known.get(key);
        const delay = info?.delay ?? null;
        const expected = at + (delay ?? 0);
        const platform = livePlatform(json.platform, info);
        return {
          at,
          expected,
          json: {
            ...json,
            platform,
            platformLive: platform !== json.platform,
            minutes: minutesBetween(from, at),
            expectedMinutes: minutesBetween(from, expected),
            delay,
            canceled: info?.canceled ?? false,
          },
        };
      })
      // Looked back at for late vehicles: only those still to come stay.
      .filter((d) => d.at >= from || (d.json.delay !== null && !d.json.canceled && d.expected >= from))
      .sort((a, b) => a.expected - b.expected || a.at - b.at || a.json.line.localeCompare(b.json.line));
    const shown = departures.slice(0, limit);
    // The span the board's times cover: a late vehicle looked back at can be before `from`.
    const times = shown.map((d) => d.at);
    const change = loaded.clockChange(Math.min(from, ...times), Math.max(from, ...times));
    return {
      stop: stop.name,
      date: formatDate(date),
      time: loaded.clock(from),
      at: instantOf(date, from, zone).toISOString(),
      departures: shown.map((d) => d.json),
      clockChange: clockChangeJson(change),
      live: state,
      feed: loaded.info,
    };
  }

  /** Whether a board gets live delays: a source is set and the board is for now. */
  private liveWanted(date: ServiceDate, from: number, zone: string): boolean {
    if (!this.realtime) return false;
    const asked = instantOf(date, from, zone);
    return Math.abs(asked.getTime() - this.now().getTime()) <= LIVE_WITHIN * 1000;
  }

  /** Live delays for a board. Never throws for the source failing. */
  private liveFor(realtime: Realtime, loaded: Loaded, from: number, zone: string, window: number, limit: number, stopIds: string[]) {
    return this.ask(realtime, loaded, from, {
      stopIds,
      from: wallClock(loaded.feed.date, from - (from % 60), zone),
      before: LATE_LOOKBACK / 60,
      minutes: window,
      // Golemio counts departures over all the platforms, and may order them a little
      // differently: ask for more than are shown.
      limit: Math.min(1000, limit * 3 + 30),
    });
  }

  /** Ask the live source, at `at` of `loaded`'s day; a failure gives no delays (logged at most once a minute), not an error. */
  private async ask(realtime: Realtime, loaded: Loaded, at: number, query: LiveQuery) {
    const now = this.now();
    try {
      const known = await realtime.departures(query);
      return { known: ofItsDay(loaded, at, known), state: "on" as const };
    } catch (e) {
      if (!(e instanceof RealtimeError)) throw e;
      // Logged at most once a minute: a board refreshes every 30 s.
      if (now.getTime() - this.liveErrorLogged > 60_000) {
        this.liveErrorLogged = now.getTime();
        this.log(`live: no delays (${e.message}); showing the timetable`);
      }
      const state: PlanResponse["live"] = e instanceof RateLimitedError ? "limited" : "error";
      return { known: new Map<string, LiveDeparture>(), state };
    }
  }

  /** How far one gets from a stop, or from where one gets to it by a time, by the timetable. */
  async reach(request: ReachRequest, signal?: AbortSignal): Promise<ReachResponse> {
    const side = request.to?.trim() ? "to" : "from";
    const place = request[side] ?? "";
    if (!place.trim()) throw new RequestError("from or to is required");
    if (side === "to" && request.from?.trim()) throw new RequestError("give from or to, not both");
    if (side === "to" && !request.time) throw new RequestError("time is required with to");
    const { date, at, zone } = await this.when(request.date, request.time, side === "to");
    const window = request.window ?? 60;
    if (!Number.isInteger(window) || window < 0 || window > 120) {
      throw new RequestError("window must be a whole number of minutes from 0 to 120");
    }
    const within = request.within ?? 60;
    if (!Number.isInteger(within) || within < 1 || within > 120) {
      throw new RequestError("within must be a whole number of minutes from 1 to 120");
    }
    const maxTransfers = changes(request.maxTransfers);
    const stepFree = request.stepFree === true;
    return this.admission.using([formatDate(date)], signal, async () => {
      const loaded = await this.load(date);
      const { name, stops } = resolve(loaded.index, place, side);
      const timetable = stepFree ? await loaded.stepFreeTimetable() : loaded.timetable;
      const limits = { minutes: window, within: within * 60, maxTransfers };
      const found = await new Slices(signal).finish(
        side === "to" ? reachingBy(timetable, { to: stops, by: at, ...limits }) : reaching(timetable, { from: stops, departAt: at, ...limits }),
      );
      return {
        from: side === "from" ? name : null,
        to: side === "to" ? name : null,
        date: formatDate(date),
        time: loaded.clock(at),
        at: instantOf(date, at, zone).toISOString(),
        window,
        within,
        stepFree,
        stops: found.map(({ stop, best, typical, worst }) => {
          const { id, name, lat, lon } = loaded.feed.stops[stop]!;
          return { id, name, lat, lon, best, typical, worst };
        }),
        walk: { minutes: 15, metresPerMinute: (DEFAULT_WALK.speed / DEFAULT_WALK.detour) * 60 },
        feed: loaded.info,
      };
    });
  }

  /** Journeys; `signal` aborts when nobody waits for them any more. */
  async plan(request: PlanRequest, signal?: AbortSignal): Promise<PlanResponse> {
    if (request.arriveBy && !request.time) throw new RequestError("time is required with arriveBy");
    const { date, at, zone } = await this.when(request.date, request.time, request.arriveBy);
    const window = request.window ?? 60;
    if (!Number.isInteger(window) || window < 0 || window > 24 * 60) {
      throw new RequestError("window must be a whole number of minutes from 0 to 1440");
    }
    const maxTransfers = changes(request.maxTransfers);
    const steps = { earlier: request.earlier ?? 0, later: request.later ?? 0 };
    for (const side of ["earlier", "later"] as const) {
      if (!Number.isInteger(steps[side]) || steps[side] < 0 || steps[side] > MAX_STEPS) {
        throw new RequestError(`${side} must be a whole number from 0 to ${MAX_STEPS}`);
      }
    }
    // Earlier and later ones may be on the day before or after.
    const dates = [0, ...(steps.earlier + steps.later > 0 ? [-1, 1] : [])].map((n) => formatDate(addDays(date, n)));
    return this.admission.using(dates, signal, () => this.journeys(request, { date, at, zone, window, maxTransfers, steps }, signal));
  }

  private async journeys(
    request: PlanRequest,
    { date, at, zone, window, maxTransfers, steps }: { date: ServiceDate; at: number; zone: string; window: number; maxTransfers: number; steps: Record<Side, number> },
    signal: AbortSignal | undefined,
  ): Promise<PlanResponse> {
    const started = performance.now();
    const loaded = await this.load(date);
    const from = resolve(loaded.index, request.from, "from");
    const to = resolve(loaded.index, request.to, "to");
    const query = { from: from.stops, to: to.stops, maxTransfers };
    const stepFree = request.stepFree === true;
    const timetableOf = (l: Loaded) => (stepFree ? l.stepFreeTimetable() : l.timetable);
    const asked: Day = { date, loaded, timetable: await timetableOf(loaded), offset: 0, skip: new Set(), known: new Map() };
    const days = new Map<number, Day | undefined>([[0, asked]]);
    /** The day asked about (0), the one before (-1) or after (1); undefined outside the timetable. */
    const dayAt = async (n: number): Promise<Day | undefined> => {
      if (days.has(n)) return days.get(n);
      const other = addDays(date, n);
      let day: Day | undefined;
      if (covers(loaded.info, other)) {
        const l = await this.load(other);
        const timetable = await timetableOf(l);
        const offset = (serviceDayStart(other, zone) - serviceDayStart(date, zone)) / 1000;
        const shown = {
          ...l,
          clock: (seconds: number) => loaded.clock(seconds + offset),
          clockChange: (a: number, b: number) => loaded.clockChange(a + offset, b + offset),
        };
        // A new feed swapped in just now numbers its stops anew: not to be mixed with this one.
        if (l.info === loaded.info) day = { date: other, loaded: shown, timetable, offset, skip: new Set(), known: new Map() };
      }
      days.set(n, day);
      return day;
    };

    // Planned on the timetable, then asked about live; rides found cancelled are planned around
    // (the trips skipped), and the new journeys asked about in turn.
    const slices = new Slices(signal);
    const beyond = { dayAt: (n: number) => slices.during(() => dayAt(n)), query, short: !request.list, slices, lookFor: this.lookFor };
    const avoided: AvoidedJson[] = [];
    let found: Found[];
    let ends: PlanResponse["ends"];
    let state: PlanResponse["live"];
    /** The journeys planned around since: their cancelled rides may run after all. */
    const dropped: Found[] = [];
    for (let round = 0; ; round++) {
      const search = { ...query, window: window * 60, skip: asked.skip };
      const first = await slices.finish(
        request.arriveBy
          ? arrivingBy(asked.timetable, { ...search, arriveBy: at }, request.list)
          : (request.list ? profiling : planning)(asked.timetable, { ...search, departAt: at }),
      );
      found = first.map((journey) => ({ day: asked, journey, added: null }));
      // Nothing worth taking leaves before the first one found (or, arriving by a time, after the
      // last one and is there in time): the others lie on both sides of it.
      const departures = first.map((j) => j.departure);
      const here = departures.length === 0 ? at : request.arriveBy ? Math.max(...departures) + 1 : Math.min(...departures);
      // A list has everything of its window, up to a day of it: no need to look through that again.
      const end = at + window * 60 + 1;
      const listed = request.list && request.arriveBy ? { from: at - window * 60, until: at + 1 } : undefined;
      const toLater = request.list && !request.arriveBy && departures.some((d) => d < end) ? end : here;
      const before = await around("earlier", steps.earlier, here, found, { ...beyond, listed });
      const after = await around("later", steps.later, toLater, found, beyond);
      if (before.found.length + after.found.length > 0) {
        const all = [...found, ...before.found, ...after.found];
        // An added one is beaten by another only across midnight, where each day's timetable knows
        // a part. One the search itself found can be: it looked only at what leaves in its window,
        // and 09:36->09:49 beats 09:27->09:49 from outside it. That was asked for, and may be the
        // one selected, so it stays.
        found = all.filter((f) => !f.added || !all.some((other) => beats(other, f)));
        found.sort((a, b) => leaves(a) - leaves(b) || arrives(a) - arrives(b));
      }
      ends = { earlier: before.end, later: after.end };

      state = "off";
      let cancelled = 0;
      for (const day of days.values()) {
        if (!day) continue;
        const journeys = found.filter((f) => f.day === day).map((f) => f.journey);
        const live = await slices.during(() => this.liveForJourneys(day.loaded, zone, journeys));
        day.known = live.known;
        if (live.state !== "off" && (state === "off" || state === "on")) state = live.state;
        if (round >= REPLANS) continue;
        // Skipped trips can't come back, so these are new.
        for (const c of cancelledRides(day.loaded, journeys, live.known)) {
          day.skip.add(c.tripId);
          avoided.push(c.json);
          cancelled++;
        }
      }
      if (cancelled === 0) break;
      dropped.push(...found);
    }
    const answeredAt = this.now();
    const now = serviceSeconds(answeredAt, date, zone);
    const walk = directWalk(asked.timetable, from.stops, to.stops);
    const journeys: PlannedJourneyJson[] = [];
    for (const f of found) {
      const { day, journey: j, added } = f;
      const gone = leftFrom(j, now - day.offset, firstVehicle(j, day.loaded.feed, day.known));
      const json: PlannedJourneyJson = {
        ...journeyJson(day.loaded, j, day.timetable, day.known),
        left: now - day.offset >= gone,
        leftAt: instantOf(day.date, gone, zone).toISOString(),
        added,
        missesDeadline: request.arriveBy === true && arrives(f) > at,
      };
      const fallback = fallbackFor(day.loaded, j, json, day.timetable, day.known, { ...query, skip: day.skip });
      journeys.push(fallback ? { ...json, fallback } : json);
      await slices.pause();
    }
    const wait = Math.max(REFRESH_AFTER, REFRESH_SHARE * (performance.now() - started));
    const refreshAt = this.realtime ? liveAgainAt([...found, ...dropped], now, zone, answeredAt.getTime() + wait) : Infinity;
    return {
      from: from.name,
      to: to.name,
      date: formatDate(date),
      time: loaded.clock(at),
      arriveBy: request.arriveBy === true,
      stepFree,
      walk: Number.isFinite(walk) ? { minutes: Math.ceil(walk / 60) } : null,
      journeys,
      ends,
      live: state,
      answeredAt: answeredAt.toISOString(),
      refreshAt: Number.isFinite(refreshAt) ? new Date(refreshAt).toISOString() : null,
      avoided,
      feed: loaded.info,
    };
  }

  /**
   * Live delays for the rides of these journeys that leave within the next hour, or were due
   * lately: one question for all the stops where they get on. Shortly after midnight that can be
   * a journey of the service day before (its 24:10), so `date` needn't be today.
   */
  private async liveForJourneys(loaded: Loaded, zone: string, journeys: Journey[]) {
    const none = { known: new Map<string, LiveDeparture>(), state: "off" as const };
    if (!this.realtime) return none;
    const { feed } = loaded;
    const nowSeconds = serviceSeconds(this.now(), feed.date, zone);
    const soon = journeys
      .flatMap((j) => j.legs)
      .filter((l) => l.kind === "ride" && l.departure >= nowSeconds - JOURNEY_LOOKBACK && l.departure <= nowSeconds + JOURNEY_HORIZON);
    if (soon.length === 0) return none;
    const stopIds = [...new Set(soon.map((l) => feed.stops[l.from]!.id))];
    const minute = Math.floor(nowSeconds / 60) * 60; // below 0 for a journey of tomorrow
    // Further back only when a ride was due then: what is looked back at takes room in the answer.
    const oldest = Math.min(...soon.map((l) => l.departure));
    return this.ask(this.realtime, loaded, nowSeconds, {
      stopIds,
      from: wallClock(feed.date, minute, zone),
      before: Math.max(LIVE_WITHIN / 60, Math.ceil((minute - oldest) / 60)),
      minutes: JOURNEY_HORIZON / 60 + 1,
      limit: 1000,
    });
  }
}

/**
 * Live data name a trip as the feed does, not which day's run it is. A day's timetable can have
 * two: its own, and the day before's, still on its way after midnight (`prevId`). The one that
 * leaves the stop nearest to `at` is meant; tonight's run isn't late because last night's was.
 */
function ofItsDay({ feed, tripById }: Loaded, at: number, known: ReadonlyMap<string, LiveDeparture>): Map<string, LiveDeparture> {
  const result = new Map<string, LiveDeparture>();
  for (const [key, live] of known) {
    const [tripId, stopId] = [key.slice(0, key.lastIndexOf("|")), key.slice(key.lastIndexOf("|") + 1)];
    const stop = feed.stopById.get(stopId);
    const away = (id: string) => {
      const trip = tripById.get(id);
      const i = trip && stop !== undefined ? trip.stops.indexOf(stop) : -1;
      return i < 0 ? Infinity : Math.abs(trip!.departures[i]! - at);
    };
    const id = away(prevId(tripId)) < away(tripId) ? prevId(tripId) : tripId;
    result.set(liveKey(id, stopId), live);
  }
  return result;
}

/** Whether the timetable covers a date (or doesn't say which it does). */
function covers({ firstDate, lastDate }: FeedInfo, date: ServiceDate): boolean {
  return !firstDate || (formatDate(date) >= firstDate && formatDate(date) <= lastDate);
}

/** What both sides of a list are searched with. */
interface Beyond {
  readonly dayAt: (n: number) => Promise<Day | undefined>;
  readonly query: { from: number[]; to: number[]; maxTransfers: number };
  readonly short: boolean;
  readonly slices: Slices;
  readonly lookFor: number;
  /** Arrivals of the day asked about that are all shown already. */
  readonly listed?: Arrivals | undefined;
}

/**
 * The next `steps` steps of journeys that leave before `here` ("earlier") or from `here` on
 * ("later"), without the ones already `shown`: from the timetable of the day asked about, then of
 * the day next to it. The short answer can show 20:06 and 20:29: later ones than both are what
 * is asked for, but the ones between would be missed, so they come too and aren't counted. A departure
 * after midnight is looked up in the timetable of its own date, which has the night's vehicles and
 * the morning's.
 */
async function around(
  side: Side,
  steps: number,
  here: number,
  shown: Found[],
  { dayAt, query, short, slices, lookFor, listed }: Beyond,
): Promise<{ found: Found[]; end: EndJson | null }> {
  const found: Found[] = [];
  if (steps === 0) return { found, end: null };
  const times = shown.map(leaves);
  const isBeyond = side === "later" ? (f: Found) => leaves(f) > Math.max(...times) : (f: Found) => leaves(f) < Math.min(...times);
  let beyond = 0;
  const enough = () => beyond >= steps * STEP || found.length >= steps * STEP + MAX_BETWEEN;
  const goingOn = (date: ServiceDate): EndJson | null => (steps === MAX_STEPS ? { reason: "steps", date: formatDate(date) } : null);
  const stopAt = slices.worked + lookFor;
  const asked = (await dayAt(0))!;
  let end: EndJson = { reason: "day", date: formatDate(asked.date) };
  const zone = asked.loaded.info.timeZone;
  for (const n of side === "later" ? [-1, 0, 1] : [1, 0, -1]) {
    const date = addDays(asked.date, n);
    const offset = (serviceDayStart(date, zone) - serviceDayStart(asked.date, zone)) / 1000;
    // After the timetable's last date there is only that date's own to tell of its night buses.
    const last = n === 0 && !covers(asked.loaded.info, addDays(date, 1));
    const length = last ? Infinity : serviceDayLength(date, zone);
    const [from, until] = side === "later" ? [Math.max(0, here - offset), length] : [0, Math.min(length, here - offset)];
    if (from >= until) continue; // all of that day is on the other side
    const day = await dayAt(n);
    if (!day) {
      const { firstDate, lastDate } = asked.loaded.info;
      if (side === "later" && formatDate(date) > lastDate) end = { reason: "timetable", date: lastDate };
      if (side === "earlier" && formatDate(date) < firstDate) end = { reason: "timetable", date: firstDate };
      continue;
    }
    end = { reason: "day", date: formatDate(date) };
    const search = { ...query, skip: day.skip };
    const journeys =
      side === "later"
        ? laterJourneys(day.timetable, search, from, until, short)
        : earlierJourneys(day.timetable, search, from, until, short, n === 0 ? listed : undefined);
    for (const journey of journeys) {
      await slices.pause();
      if (slices.worked > stopAt) {
        // With all that was asked for, it is only not known whether there is another.
        return { found, end: enough() ? goingOn(date) : { reason: "time", date: formatDate(date) } };
      }
      if (!journey) continue;
      const next: Found = { day, journey, added: side };
      if (shown.some((f) => sameTimes(f, next))) continue;
      // Not between two that leave in the same minute: the one left out could be the faster.
      if (enough() && Math.floor(leaves(next) / 60) !== Math.floor(leaves(found.at(-1)!) / 60)) {
        return { found, end: goingOn(date) };
      }
      found.push(next);
      if (isBeyond(next)) beyond++;
    }
  }
  return { found, end };
}

/** What live data say about a journey's first vehicle where one gets on. */
function firstVehicle(journey: Journey, feed: Feed, known: ReadonlyMap<string, LiveDeparture>): LiveDeparture | undefined {
  const ride = journey.legs.find((l) => l.kind === "ride");
  return ride && known.get(liveKey(ride.tripId, feed.stops[ride.from]!.id));
}

/** Whether a journey can't be caught any more at `now` (seconds of its service day): see leftFrom. */
export function hasLeft(journey: Journey, now: number, live?: LiveDeparture): boolean {
  return now >= leftFrom(journey, now, live);
}

/**
 * From when (seconds of its service day) a journey can't be caught any more, as known at `now`: the
 * minute it leaves in is over, as on a departures board. A late first vehicle (`live`) leaves when
 * it is expected, and one still at the stop hasn't left; a walk to it starts that much later too.
 */
function leftFrom(journey: Journey, now: number, live?: LiveDeparture): number {
  const minute = Math.floor(now / 60) * 60;
  const over = (leaves: number) => (Math.floor(leaves / 60) + 1) * 60;
  const ride = journey.legs.find((l) => l.kind === "ride");
  if (!ride) return over(journey.departure);
  const walk = ride.departure - journey.departure;
  let leaves = ride.departure + (live?.delay ?? 0);
  if (live?.atStop && !live.canceled) leaves = Math.max(leaves, minute);
  return over(leaves - walk);
}

/**
 * When live data may say something new about these journeys (ms since 1970), as known at `now`
 * (seconds of the day asked about): `soon` if a ride they are asked about for is still to come,
 * else when the first one will be asked about; Infinity when none will. See liveForJourneys.
 */
function liveAgainAt(found: readonly Found[], now: number, zone: string, soon: number): number {
  let next = Infinity;
  for (const { day, journey } of found) {
    const here = now - day.offset;
    const minute = Math.floor(here / 60) * 60;
    for (const leg of journey.legs) {
      if (leg.kind !== "ride" || leg.departure < here - JOURNEY_LOOKBACK) continue;
      const delay = day.known.get(liveKey(leg.tripId, day.loaded.feed.stops[leg.from]!.id))?.delay ?? 0;
      if (leg.departure + delay < minute) continue; // gone
      const asked = leg.departure - JOURNEY_HORIZON;
      next = Math.min(next, asked <= here ? soon : instantOf(day.date, asked, zone).getTime());
    }
  }
  return next;
}

function changes(most = 4): number {
  if (!Number.isInteger(most) || most < 0 || most > 10) throw new RequestError("maxTransfers must be a whole number from 0 to 10");
  return most;
}

function resolve(index: StopIndex, text: string, field: string): { name: string; stops: number[] } {
  if (!text.trim()) throw new RequestError(`${field} is required`);
  const match: StopMatch = index.find(text);
  if (match.kind === "found") return match;
  if (match.kind === "ambiguous") throw new RequestError(`${field}: "${text}" matches several stops`, match.names);
  throw new RequestError(`${field}: no stop called "${text}"`, match.suggestions);
}

function stopJson(feed: Feed, index: number): StopJson {
  const s = feed.stops[index]!;
  return { name: s.name, platform: s.platform, lat: s.lat, lon: s.lon };
}

function point(feed: Feed, index: number): LatLon {
  const s = feed.stops[index]!;
  return [s.lat, s.lon];
}

function clockChangeJson(change: ClockChange | undefined): JourneyJson["clockChange"] {
  return change ? { before: change.before, after: change.after, minutes: change.minutes } : null;
}

export function journeyJson(
  loaded: Loaded,
  journey: Journey,
  timetable: Timetable = loaded.timetable,
  live: ReadonlyMap<string, LiveDeparture> = new Map(),
): JourneyJson {
  const { feed } = loaded;
  const known = (leg: Leg) => (leg.kind === "ride" ? live.get(liveKey(leg.tripId, feed.stops[leg.from]!.id)) : undefined);
  // A change is at risk when the vehicle before, as late as it is now, arrives after this one
  // leaves (as late as this one is, if known), counting the walk between them.
  let before: { arrival: number; delay: number | null } | undefined;
  let walking = 0;
  const atRisk = journey.legs.map((leg) => {
    if (leg.kind === "walk") {
      walking += leg.arrival - leg.departure;
      return false;
    }
    const delay = known(leg)?.delay ?? null;
    const risk = before?.delay != null && before.arrival + before.delay + walking > leg.departure + (delay ?? 0);
    before = { arrival: leg.arrival, delay };
    walking = 0;
    return risk;
  });
  return {
    departure: loaded.clock(journey.departure),
    arrival: loaded.clock(journey.arrival),
    minutes: minutesBetween(journey.departure, journey.arrival),
    transfers: journey.transfers,
    clockChange: clockChangeJson(loaded.clockChange(journey.departure, journey.arrival)),
    legs: journey.legs.map((leg, i) => legJson(loaded, leg, timetable, known(leg), atRisk[i]!)),
  };
}

/**
 * For a journey with a cancelled ride or a change at risk: search again from where the ride
 * before leaves one, from when it is expected there, so the vehicle that may be gone isn't
 * counted on (it leaves, as late as it is, before one can be at it). Without a ride before (a
 * cancelled first ride), from any stop the search could start at (one who hasn't left can go
 * to another platform: at Karlovo náměstí, metro B instead of the tram), from when the journey
 * leaves. Trips that live data say are cancelled, that one among them, aren't taken.
 */
export function fallbackFor(
  loaded: Loaded,
  journey: Journey,
  json: JourneyJson,
  timetable: Timetable,
  live: ReadonlyMap<string, LiveDeparture>,
  query: { from: number[]; to: number[]; maxTransfers: number; skip?: ReadonlySet<string> },
): FallbackJson | undefined {
  const leg = json.legs.findIndex((l) => l.kind === "ride" && (l.canceled || l.changeAtRisk));
  if (leg < 0) return undefined;
  const ride = json.legs[leg] as Extract<LegJson, { kind: "ride" }>;
  let i = leg - 1;
  while (i >= 0 && journey.legs[i]!.kind !== "ride") i--;
  let start: number[];
  let from: StopJson;
  let departAt: number;
  if (i >= 0) {
    const before = journey.legs[i]!;
    const late = json.legs[i]!;
    start = [before.to];
    from = stopJson(loaded.feed, before.to);
    departAt = before.arrival + (late.kind === "ride" ? (late.delay ?? 0) : 0);
  } else {
    start = query.from;
    from = { ...stopJson(loaded.feed, journey.legs[0]!.from), platform: "" };
    departAt = journey.departure;
  }
  const skip = new Set<string>(query.skip);
  for (const [key, known] of live) if (known.canceled) skip.add(key.slice(0, key.lastIndexOf("|")));
  // Of the journeys from there (fewer changes, or earlier), the one that arrives first.
  const best = plan(timetable, { from: start, to: query.to, departAt, maxTransfers: query.maxTransfers, skip }).at(-1);
  return {
    leg,
    reason: ride.canceled ? "canceled" : "late",
    from,
    at: loaded.clock(departAt),
    journey: best ? journeyJson(loaded, best, timetable, live) : null,
    later: best ? minutesBetween(journey.arrival, best.arrival) : null,
  };
}

/** The rides of these journeys that live data say are cancelled, each trip once. */
export function cancelledRides(loaded: Loaded, journeys: Journey[], live: ReadonlyMap<string, LiveDeparture>) {
  const found = new Map<string, { tripId: string; json: AvoidedJson }>();
  for (const journey of journeys) {
    for (const leg of journey.legs) {
      if (leg.kind !== "ride") continue;
      if (!live.get(liveKey(leg.tripId, loaded.feed.stops[leg.from]!.id))?.canceled) continue;
      const route = loaded.feed.routes.get(leg.routeId);
      found.set(leg.tripId, {
        tripId: leg.tripId,
        json: {
          mode: route ? (MODES[route.type] ?? "line") : "line",
          line: route?.shortName || route?.longName || leg.routeId,
          headsign: leg.headsign,
          from: stopJson(loaded.feed, leg.from),
          departure: loaded.clock(leg.departure),
        },
      });
    }
  }
  return [...found.values()];
}

function legJson(
  { feed, tripById, shapes, clock }: Loaded,
  leg: Leg,
  timetable: Timetable,
  live: LiveDeparture | undefined,
  changeAtRisk: boolean,
): LegJson {
  const times = { departure: clock(leg.departure), arrival: clock(leg.arrival) };
  if (leg.kind === "walk") {
    return {
      kind: "walk",
      from: stopJson(feed, leg.from),
      to: stopJson(feed, leg.to),
      ...times,
      minutes: Math.max(1, minutesBetween(leg.departure, leg.arrival)),
      path: [point(feed, leg.from), point(feed, leg.to)],
      street: viaStreet(timetable, leg.from, leg.to),
    };
  }
  const route = feed.routes.get(leg.routeId);
  // The stops passed: the trip's stops from where one gets on to where one gets off.
  const trip = tripById.get(leg.tripId);
  let path: LatLon[] = [point(feed, leg.from), point(feed, leg.to)];
  let shaped: LatLon[] | undefined;
  const passed: PassedStop[] = [];
  if (trip) {
    const stops = [...trip.stops];
    const start = stops.findIndex((s, i) => s === leg.from && trip.departures[i] === leg.departure);
    if (start >= 0) {
      const end = start + leg.stopCount;
      path = stops.slice(start, end + 1).map((s) => point(feed, s));
      const shape = shapes.get(trip.shapeId);
      if (shape) shaped = cut(shape, onShape(feed, trip, start), onShape(feed, trip, end));
      for (let i = start + 1; i < end; i++) {
        if (!trip.canBoard[i] && !trip.canAlight[i]) continue;
        passed.push({ ...stopJson(feed, trip.stops[i]!), arrival: clock(trip.arrivals[i]!) });
      }
    }
  }
  return {
    kind: "ride",
    mode: route ? (MODES[route.type] ?? "line") : "line",
    line: route?.shortName || route?.longName || leg.routeId,
    color: route?.color ?? "",
    textColor: route?.textColor ?? "",
    headsign: leg.headsign,
    // Where one gets on, with a train's track for the day once it is known.
    from: { ...stopJson(feed, leg.from), platform: livePlatform(feed.stops[leg.from]!.platform, live) },
    to: stopJson(feed, leg.to),
    ...times,
    stops: leg.stopCount,
    access: combinedAccess([trip?.wheelchair ?? 0, feed.stops[leg.from]!.wheelchair, feed.stops[leg.to]!.wheelchair]),
    path: shaped ?? path,
    shape: shaped !== undefined,
    passed,
    delay: live?.delay ?? null,
    canceled: live?.canceled ?? false,
    changeAtRisk,
  };
}

/** The platform to show: a live one (a train's track for the day) where known, else the timetable's. */
function livePlatform(timetable: string, live: LiveDeparture | undefined): string {
  return live?.platform ?? timetable;
}

function onShape(feed: Feed, trip: Feed["trips"][number], i: number) {
  const stop = feed.stops[trip.stops[i]!]!;
  return { lat: stop.lat, lon: stop.lon, dist: trip.distances[i]! };
}

/** One "no" makes the leg not step-free; it is confirmed only when every part says yes. */
export function combinedAccess(parts: Access[]): "yes" | "no" | "unknown" {
  if (parts.includes(2)) return "no";
  return parts.every((p) => p === 1) ? "yes" : "unknown";
}


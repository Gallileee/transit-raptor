/**
 * transit-raptor plan  --gtfs DIR --from NAME --to NAME [--date YYYY-MM-DD]
 *                      [--time HH:MM | --arrive-by HH:MM]
 *                      [--max-transfers N] [--window MIN] [--list] [--step-free]
 * transit-raptor stops --gtfs DIR --search TEXT
 * transit-raptor departures --gtfs DIR --stop NAME [--date] [--time] [--limit 20] [--window 120]
 * transit-raptor serve --gtfs DIR [--port 8080] [--host 127.0.0.1] [--reload MIN] [--download URL]
 * Every command also takes [--cache DIR | --no-cache].
 *
 * Exit codes: 0 = journeys (stops, departures) found, 1 = none, 2 = bad input or feed.
 */
import type { Server } from "node:http";
import { parseArgs } from "node:util";
import { arriveBy } from "./arrive-by.js";
import { clockChangeText, coverageNote, formatJourney } from "./format.js";
import { defaultCacheDir, openFeed } from "./cache.js";
import { downloadFeed, hasFeed } from "./download.js";
import { FeedError, feedForDate } from "./gtfs.js";
import { type Journey, plan, profile } from "./raptor.js";
import { createAppServer } from "./server.js";
import { GolemioRealtime } from "./realtime.js";
import { hasLeft, Planner, RequestError } from "./service.js";
import { StopIndex, type StopMatch } from "./stops.js";
import { clockChangeBetween, clockFor, clockSeconds, dateIn, deadline, formatDate, localZone, parseClock, parseDate, serviceSeconds, TimeError } from "./time.js";
import { buildTimetable, directWalk } from "./timetable.js";

const USAGE = `Usage:
  transit-raptor plan  --gtfs DIR --from NAME --to NAME [--date YYYY-MM-DD]
                       [--time HH:MM | --arrive-by HH:MM]
                       [--max-transfers N] [--window MIN] [--list] [--step-free]
  transit-raptor stops --gtfs DIR --search TEXT
  transit-raptor departures --gtfs DIR --stop NAME [--date YYYY-MM-DD] [--time HH:MM]
                       [--limit 20] [--window 120]
  transit-raptor serve --gtfs DIR [--port 8080] [--host 127.0.0.1] [--reload MIN]
                       [--download URL]

DIR is an unzipped GTFS feed (e.g. data/pid after npm run fetch-pid).
Date and time default to now (local time).
plan shows the fastest journey for each number of transfers, leaving as late as possible within
--window minutes of --time (default 60). --list shows every journey worth taking in the window.
--arrive-by finds the journeys that leave last and are there by that time; --window is then how
long before it they may arrive.
Journeys that have already left by the timetable are marked.
--step-free keeps to vehicles, stops and changes usable with a wheelchair (no stairs or
escalators); stops and vehicles the feed says nothing about are allowed.
departures lists the next departures from every platform of a stop, from the timetable:
at most --limit, within --window minutes of --time.
serve runs the web pages (journeys on a map, a departures board) and their JSON API
(/api/plan, /api/stops, /api/departures, /api/feed).
The feed is read once into a binary cache (DIR/.transit-raptor-cache, or --cache DIR) that
later runs load in a fraction of the time; it is rebuilt when a feed file changes.
--no-cache reads the CSV files every time and writes nothing.
serve looks for a new download of the feed every --reload minutes (default 5, 0 = never) and
switches to it without a restart once its files stop changing.
--download makes serve fetch the feed itself: the zip at URL is unpacked into DIR at the start,
and again when the publisher has a new one (it asks every hour). While that fails, the feed
in DIR stays in use.
With GOLEMIO_API_KEY set in the environment (a free key from https://api.golemio.cz/api-keys),
serve and departures add live delays to departure boards for now.`;

class UsageError extends Error {}

export interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
  now: () => Date;
  /** The environment (for GOLEMIO_API_KEY); process.env when not given. */
  env?: Readonly<Record<string, string | undefined>>;
}

/** Live delays from Golemio when GOLEMIO_API_KEY is set; the key itself is never printed. */
function withRealtime(planner: Planner, io: Io): Planner {
  const env = io.env ?? process.env;
  const key = env.GOLEMIO_API_KEY?.trim();
  // GOLEMIO_API_URL points elsewhere (a test server, a proxy); Golemio itself by default.
  const baseUrl = env.GOLEMIO_API_URL?.trim() || undefined;
  if (key) planner.realtime = new GolemioRealtime(key, baseUrl ? { baseUrl } : {});
  return planner;
}

const defaultIo: Io = { out: (l) => console.log(l), err: (l) => console.error(l), now: () => new Date() };

export async function main(argv: string[], io: Io = defaultIo): Promise<number> {
  try {
    return await run(argv, io);
  } catch (e) {
    if (e instanceof UsageError || e instanceof TimeError || e instanceof FeedError) {
      io.err(`transit-raptor: ${e.message}`);
      if (e instanceof UsageError) io.err(USAGE);
      return 2;
    }
    throw e;
  }
}

async function run(argv: string[], io: Io): Promise<number> {
  const [command, ...rest] = argv;
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      options: {
        gtfs: { type: "string" },
        from: { type: "string" },
        to: { type: "string" },
        date: { type: "string" },
        time: { type: "string" },
        "arrive-by": { type: "string" },
        "max-transfers": { type: "string", default: "4" },
        window: { type: "string" },
        stop: { type: "string" },
        limit: { type: "string", default: "20" },
        list: { type: "boolean", default: false },
        "step-free": { type: "boolean", default: false },
        search: { type: "string" },
        port: { type: "string", default: "8080" },
        host: { type: "string", default: "127.0.0.1" },
        cache: { type: "string" },
        "no-cache": { type: "boolean", default: false },
        reload: { type: "string", default: "5" },
        download: { type: "string" },
      },
      strict: true,
    });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  const { values } = parsed;
  if (command !== "plan" && command !== "stops" && command !== "serve" && command !== "departures") {
    throw new UsageError(command ? `unknown command "${command}"` : "no command");
  }
  if (!values.gtfs) throw new UsageError("--gtfs is required");
  if (values.cache !== undefined && values["no-cache"]) throw new UsageError("--cache and --no-cache don't go together");
  const cacheDir = values["no-cache"] ? undefined : (values.cache ?? defaultCacheDir(values.gtfs));
  if (command === "serve") return serve(values.gtfs, values.port, values.host, values.reload, values.download, cacheDir, io);
  if (command === "departures") {
    if (!values.stop) throw new UsageError("--stop is required");
    const whole = (text: string | undefined) => (text === undefined ? undefined : /^\d+$/.test(text) ? Number(text) : NaN);
    return departures(withRealtime(new Planner(values.gtfs, io.now, 1, io.err, cacheDir), io), io, {
      stop: values.stop,
      date: values.date,
      time: values.time,
      limit: whole(values.limit),
      window: whole(values.window),
    });
  }

  const asked = values.date ? parseDate(values.date) : undefined;

  const started = performance.now();
  const { compiled } = await openFeed(values.gtfs, { cacheDir, log: io.err, shapes: false });
  // Today and now as the feed's clocks read them, wherever this runs.
  const zone = compiled.timeZone ?? localZone();
  const now = io.now();
  const today = dateIn(now, zone);
  const by = values["arrive-by"];
  const arrive = by === undefined ? undefined : deadline(asked ?? today, parseClock(by), zone);
  const date = arrive?.date ?? asked ?? today;
  const feed = feedForDate(compiled, date);
  const index = new StopIndex(feed.stops);

  if (command === "stops") {
    if (!values.search) throw new UsageError("--search is required");
    const match = index.find(values.search, 30);
    const names =
      match.kind === "found" ? [match.name] : match.kind === "ambiguous" ? match.names : match.suggestions;
    for (const name of names) io.out(name);
    return names.length > 0 ? 0 : 1;
  }

  if (!values.from || !values.to) throw new UsageError("--from and --to are required");
  if (arrive && values.time !== undefined) throw new UsageError("--time and --arrive-by don't go together");
  const maxTransfers = Number(values["max-transfers"]);
  if (!Number.isInteger(maxTransfers) || maxTransfers < 0 || maxTransfers > 10) {
    throw new UsageError("--max-transfers must be a whole number from 0 to 10");
  }
  const window = Number(values.window ?? "60");
  if (!Number.isInteger(window) || window < 0 || window > 24 * 60) {
    throw new UsageError("--window must be a whole number of minutes from 0 to 1440");
  }
  const nowSeconds = serviceSeconds(now, today, zone);
  // --time and --arrive-by are read off the clock, as the journeys are printed.
  const at = arrive ? arrive.at : values.time ? clockSeconds(date, parseClock(values.time), zone) : nowSeconds - (nowSeconds % 60);
  const from = resolve(index, values.from, "--from");
  const to = resolve(index, values.to, "--to");

  const timetable = buildTimetable(feed, { stepFree: values["step-free"] });
  const loaded = performance.now();
  const query = { from: from.stops, to: to.stops, maxTransfers, window: window * 60 };
  const journeys: Journey[] =
    arrive
      ? arriveBy(timetable, { ...query, arriveBy: at }, values.list)
      : (values.list ? profile : plan)(timetable, { ...query, departAt: at });
  const searched = performance.now();

  io.err(
    `Loaded ${feed.trips.length} trips on ${formatDate(date)} (${timetable.patterns.length} patterns, ` +
      `${feed.stops.length} stops) in ${Math.round(loaded - started)} ms; search ${Math.round(searched - loaded)} ms`,
  );
  const note = coverageNote(compiled, date);
  if (note) io.err(note);
  const clock = clockFor(date, zone);
  const goal = arrive ? `arriving by ${clock(at)}` : "";
  const walk = directWalk(timetable, from.stops, to.stops);
  const onFoot = Number.isFinite(walk) ? `about ${Math.ceil(walk / 60)} min` : "";
  if (journeys.length === 0) {
    const how = values["step-free"] ? " step-free" : "";
    if (onFoot) {
      io.out(`No${how} journey from ${from.name} to ${to.name}${goal && ` ${goal}`} is faster than walking, ${onFoot}.`);
      return 1;
    }
    io.out(`No${how} journey from ${from.name} to ${to.name}${goal && ` ${goal}`} with at most ${maxTransfers} transfers.`);
    return 1;
  }
  io.out(`${from.name} -> ${to.name}, ${formatDate(date)}${goal && `, ${goal}`}`);
  if (onFoot) io.out(`On foot it is ${onFoot}; only journeys faster than that are listed.`);
  // This command asks for no live data, so a late vehicle may still be there.
  const left = journeys.map((j) => hasLeft(j, serviceSeconds(now, date, zone)));
  const allLeft = left.every(Boolean);
  journeys.forEach((journey, i) => {
    const change = clockChangeBetween(date, journey.departure, journey.arrival, zone);
    io.out(`\n${formatJourney(feed, journey, timetable, clock, change, left[i] && !allLeft)}`);
  });
  if (allLeft) {
    const what = journeys.length === 1 ? "This journey has" : "All of these have";
    io.out(`\n${what} already left by the timetable. Without --date, --time and --arrive-by the search starts now.`);
  }
  return 0;
}

async function serve(
  gtfs: string,
  portText: string,
  host: string,
  reloadText: string,
  download: string | undefined,
  cacheDir: string | undefined,
  io: Io,
): Promise<number> {
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UsageError("--port must be from 1 to 65535");
  const reload = Number(reloadText);
  if (!/^\d+$/.test(reloadText) || reload > 24 * 60) {
    throw new UsageError("--reload must be a whole number of minutes from 0 (never) to 1440");
  }
  if (download !== undefined) {
    const address = URL.parse(download);
    if (!address || !/^https?:$/.test(address.protocol) || address.username || address.password) {
      throw new UsageError("--download must be the http(s) address of a feed's zip, without a user name or password");
    }
    if (reload === 0) throw new UsageError("--download needs --reload above 0, or the new feed is never used");
  }
  // Said out loud because a container's first process gets no default handling of these: `docker
  // stop` would wait and then kill it. Answers under way are finished first.
  let server: Server | undefined;
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      io.err(`${signal}: stopping`);
      if (server?.listening) server.close(() => process.exit(0));
      else process.exit(0);
    });
  }
  if (download !== undefined) await fetchFeed(download, gtfs, io);
  const planner = withRealtime(new Planner(gtfs, io.now, 3, io.err, cacheDir), io);
  const started = performance.now();
  await planner.load(planner.today(await planner.zone())); // fail early on a bad feed, and make the first request fast (shapes too)
  io.err(`Loaded today's timetable in ${Math.round(performance.now() - started)} ms`);
  const listening = (server = createAppServer(planner, io.err));
  await new Promise<void>((resolveListen, reject) => {
    listening.once("error", reject);
    listening.listen(port, host, () => resolveListen());
  });
  io.out(`transit-raptor: http://${host}:${port}/`);
  io.err(planner.realtime ? "Live delays: from Golemio (GOLEMIO_API_KEY)" : "Live delays: off (set GOLEMIO_API_KEY to add them)");
  if (reload > 0) {
    const timer = setInterval(() => void planner.checkForNewFeed(), reload * 60_000);
    timer.unref(); // the server keeps the process alive, not the timer
    listening.once("close", () => clearInterval(timer));
    io.err(`Looking for a new feed in ${gtfs} every ${reload} min`);
  }
  if (download !== undefined) {
    // The feed is in memory by now, so nothing that goes wrong here may stop the server.
    const failed = (e: unknown) => io.err(`download: ${e instanceof Error ? e.message : String(e)}`);
    const again = () => void setTimeout(() => void fetchFeed(download, gtfs, io).catch(failed).finally(again), DOWNLOAD_EVERY_MS).unref();
    again();
  }
  return 0;
}

const DOWNLOAD_EVERY_MS = 60 * 60_000;

/** Gets the publisher's latest feed; when that fails, the one in `gtfs` (if any) has to do. */
async function fetchFeed(url: string, gtfs: string, io: Io): Promise<void> {
  const started = performance.now();
  try {
    const result = await downloadFeed(url, gtfs);
    // Without its query, which can hold a key.
    const { origin, pathname } = new URL(url);
    if (result === "new") io.err(`download: ${origin}${pathname} in ${((performance.now() - started) / 1000).toFixed(1)} s`);
  } catch (e) {
    if (!(e instanceof FeedError) || !hasFeed(gtfs)) throw e;
    io.err(`download: ${e.message}; using the feed already in ${gtfs}`);
  }
}

async function departures(planner: Planner, io: Io, request: Parameters<Planner["departures"]>[0]): Promise<number> {
  let answer;
  try {
    answer = await planner.departures(request);
  } catch (e) {
    if (!(e instanceof RequestError)) throw e;
    const hint = e.suggestions.length > 0 ? ` (did you mean: ${e.suggestions.join(", ")}?)` : "";
    throw new UsageError(`--${e.message.replace(/^stop:/, "stop:")}${hint}`);
  }
  if (answer.departures.length === 0) {
    io.out(`No departures from ${answer.stop} after ${answer.time} on ${answer.date}.`);
    return 1;
  }
  const live = { on: " (live)", error: " (live delays unavailable)", limited: " (live delays paused: too many requests)", off: "" }[answer.live];
  io.out(`Departures from ${answer.stop}, ${answer.date} ${answer.time}${live}`);
  if (answer.clockChange) io.out(clockChangeText(answer.clockChange, "departures"));
  const width = Math.max(...answer.departures.map((d) => `${d.mode} ${d.line}`.length));
  for (const d of answer.departures) {
    const platform = d.platform ? `  (platform ${d.platform})` : "";
    const towards = d.headsign ? `towards ${d.headsign}` : "";
    const late = d.canceled ? "  CANCELED" : d.delay === null ? "" : `  ${delayText(d.delay)}`;
    io.out(`  ${d.departure}  ${(d.expectedMinutes <= 0 ? "now" : `in ${d.expectedMinutes} min`).padEnd(11)}${`${d.mode} ${d.line}`.padEnd(width)}  ${towards}${platform}${late}`);
  }
  return 0;
}

/** "+3 min", "on time", "-1 min" (early) from seconds late, counted in whole minutes late. */
export function delayText(seconds: number): string {
  const minutes = Math.trunc(seconds / 60); // under a minute either way is on time
  return minutes === 0 ? "on time" : minutes > 0 ? `+${minutes} min` : `${minutes} min`;
}

function resolve(index: StopIndex, text: string, option: string): { name: string; stops: number[] } {
  const match: StopMatch = index.find(text);
  if (match.kind === "found") return match;
  if (match.kind === "ambiguous") {
    throw new UsageError(`${option} "${text}" matches several stops: ${match.names.join(", ")}`);
  }
  const hint = match.suggestions.length > 0 ? `; did you mean: ${match.suggestions.join(", ")}` : "";
  throw new UsageError(`${option}: no stop called "${text}"${hint}`);
}

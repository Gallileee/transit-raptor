/** Turning journeys into text for the terminal. */
import { type CompiledFeed, coveredDates, type Feed } from "./gtfs.js";
import type { Journey, Leg } from "./raptor.js";
import { dateKey, formatClock, formatDate, minutesBetween, type ServiceDate } from "./time.js";
import { type Timetable, viaStreet } from "./timetable.js";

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

function stopLabel(feed: Feed, index: number): string {
  const stop = feed.stops[index]!;
  return stop.platform ? `${stop.name} (${stop.platform})` : stop.name;
}

function minutes(from: number, to: number): string {
  return `${minutesBetween(from, to)} min`;
}

/** A time as printed: the timetable's by default, or the feed's clock (`clockFor`). */
type Clock = (seconds: number) => string;

/** `timetable` tells a change that goes out to the street (step-free) from one inside. */
export function formatLeg(feed: Feed, leg: Leg, timetable?: Timetable, clock: Clock = formatClock): string {
  const span = `${clock(leg.departure)}–${clock(leg.arrival)}`;
  if (leg.kind === "walk") {
    const from = feed.stops[leg.from]!;
    const to = feed.stops[leg.to]!;
    const where =
      from.name === to.name && !from.platform && !to.platform
        ? `change platforms at ${from.name}`
        : `${stopLabel(feed, leg.from)} -> ${stopLabel(feed, leg.to)}`;
    const street = timetable && viaStreet(timetable, leg.from, leg.to) ? ", out one entrance and in another" : "";
    return `  ${span}  walk ${Math.max(1, minutesBetween(leg.departure, leg.arrival))} min: ${where}${street}`;
  }
  const route = feed.routes.get(leg.routeId);
  const mode = route ? (MODES[route.type] ?? "line") : "line";
  const name = route?.shortName || route?.longName || leg.routeId;
  const towards = leg.headsign ? ` towards ${leg.headsign}` : "";
  const stops = `${leg.stopCount} stop${leg.stopCount === 1 ? "" : "s"}`;
  return `  ${span}  ${mode} ${name}${towards}: ${stopLabel(feed, leg.from)} -> ${stopLabel(feed, leg.to)} (${stops})`;
}

export function formatJourney(feed: Feed, journey: Journey, timetable?: Timetable, clock: Clock = formatClock): string {
  const header =
    `${clock(journey.departure)} -> ${clock(journey.arrival)}` +
    `  (${minutes(journey.departure, journey.arrival)}, ` +
    `${journey.transfers === 0 ? "direct" : `${journey.transfers} transfer${journey.transfers > 1 ? "s" : ""}`})`;
  return [header, ...journey.legs.map((leg) => formatLeg(feed, leg, timetable, clock))].join("\n");
}

/**
 * A note for a date outside the dates the feed covers: some lines may still run then (PID's
 * trains are published for the whole year, the rest two weeks ahead), so journeys can be found,
 * but a better one may be missing.
 */
export function coverageNote(compiled: Pick<CompiledFeed, "calendar" | "published">, date: ServiceDate): string | undefined {
  const range = coveredDates(compiled);
  if (!range) return undefined;
  const key = dateKey(date);
  const where =
    key > dateKey(range.last)
      ? `after the timetable's last date, ${formatDate(range.last)}`
      : key < dateKey(range.first)
        ? `before the timetable's first date, ${formatDate(range.first)}`
        : "";
  if (!where) return undefined;
  return `Note: ${formatDate(date)} is ${where}: only lines whose timetables reach that day are included, so a better journey may be missing.`;
}

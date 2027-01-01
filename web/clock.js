// The timetable's clock for the pages: "today" and "now" are taken in the feed's time zone
// (FeedInfo.timeZone from the API), not the device's, so a phone still set to another zone asks
// about Prague's today. The device's clock gives the instant; only the zone it is read in moves.

const pad = (n) => String(n).padStart(2, "0");

/** Whether this browser knows `zone` as an IANA time zone ("Europe/Prague"). */
export function isZone(zone) {
  if (typeof zone !== "string" || !zone.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The zone to read clocks in: the feed's when the browser knows it, else the device's (undefined). */
export function zoneOrDevice(zone) {
  return isZone(zone) ? zone : undefined;
}

/**
 * The date and the minute a clock in `zone` shows at an instant: { date: "2026-11-10",
 * time: "07:58" }. Without a zone the browser knows, the device's own clock.
 */
export function clockIn(instant, zone) {
  const parts = {};
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: zoneOrDevice(zone),
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  for (const p of format.formatToParts(instant)) if (p.type !== "literal") parts[p.type] = Number(p.value);
  return {
    date: `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`,
    time: `${pad(parts.hour)}:${pad(parts.minute)}`,
  };
}

/** How far `zone`'s clocks are ahead of UTC at an instant (ms). */
function offsetIn(ms, zone) {
  const { date, time } = clockIn(ms, zone);
  return Date.parse(`${date}T${time}Z`) - Math.floor(ms / 60_000) * 60_000;
}

const HOUR = 3_600_000;

/**
 * When to leave to be somewhere `seconds` later, at the instant `at`: "08:32", "23:50 the day before" (`date`, the one
 * asked about), or "02:45, after the clocks go back" where the clock alone would mislead. Undefined when this browser
 * doesn't know the zone.
 */
export function leaveByText(at, seconds, zone, date) {
  if (!isZone(zone)) return undefined;
  const by = Date.parse(at);
  const leave = by - seconds * 1000;
  const clock = clockIn(leave, zone);
  const text = clock.date < date ? `${clock.time} the day before` : clock.time;
  const offset = offsetIn(leave, zone);
  const change = offsetIn(by, zone) - offset;
  if (change !== 0) return `${text}, before the clocks go ${change > 0 ? "forward" : "back"}`;
  // No change on the way, but the clock may show this time twice that night.
  if (offsetIn(leave + HOUR, zone) < offset) return `${text}, before the clocks go back`;
  if (offsetIn(leave - HOUR, zone) > offset) return `${text}, after the clocks go back`;
  return text;
}

/**
 * Two nights a year times are read on two clocks: a journey "02:30 → 02:10" takes 40 minutes,
 * and a board's rows after the change read an hour earlier. The minutes shown are the real ones;
 * this says why the times don't add up. `of`: "journey" or "departures". The command line says
 * the same (src/format.ts, clockChangeText).
 */
export function clockChangeText({ before, after, minutes }, of) {
  const amount = Math.abs(minutes) === 60 ? "an hour" : `${Math.abs(minutes)} minutes`;
  const back = minutes < 0;
  const what = `The clocks go ${back ? "back" : "forward"} from ${before} to ${after}`;
  return of === "journey"
    ? `${what} during this journey, so it takes ${amount} ${back ? "longer" : "less"} than its times suggest.`
    : `${what} during these departures, so times after the change are ${amount} ${back ? "earlier" : "later"} on the clock.`;
}

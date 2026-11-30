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

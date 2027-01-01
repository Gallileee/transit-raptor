/**
 * web/clock.js: the pages read the device's clock in the feed's zone, so a phone set to another
 * zone still fills in Prague's today and now. Instants are UTC (Date.UTC), the same on any machine.
 */
import { describe, expect, it } from "vitest";
import { clockChangeText as cliText } from "../src/format.js";
import { clockChangeText, clockIn, isZone, leaveByText, zoneOrDevice } from "../web/clock.js";

const utc = (...parts: [number, number, number, number, number]) => new Date(Date.UTC(...parts));

describe("clockIn", () => {
  it("reads an instant on the feed's clock, whatever zone the device is in", () => {
    expect(clockIn(utc(2026, 10, 10, 6, 58), "Europe/Prague")).toEqual({ date: "2026-11-10", time: "07:58" });
    expect(clockIn(utc(2026, 10, 10, 6, 58), "America/New_York")).toEqual({ date: "2026-11-10", time: "01:58" });
  });

  it("is on the next date after Prague's midnight, while UTC is still on the day before", () => {
    expect(clockIn(utc(2026, 10, 10, 23, 30), "Europe/Prague")).toEqual({ date: "2026-11-11", time: "00:30" });
  });

  it("follows summer time", () => {
    expect(clockIn(utc(2026, 6, 1, 6, 0), "Europe/Prague").time).toBe("08:00");
    expect(clockIn(utc(2026, 2, 29, 0, 59), "Europe/Prague").time).toBe("01:59");
    expect(clockIn(utc(2026, 2, 29, 1, 0), "Europe/Prague").time).toBe("03:00"); // 02:00 skipped
  });

  it("writes midnight as 00, not 24", () => {
    expect(clockIn(utc(2026, 10, 10, 23, 0), "Europe/Prague").time).toBe("00:00");
  });

  it("takes the minute the clock shows, not a rounded one", () => {
    expect(clockIn(new Date(Date.UTC(2026, 10, 10, 6, 58, 59, 999)), "Europe/Prague").time).toBe("07:58");
  });

  it("uses the device's zone without a zone it knows", () => {
    const instant = utc(2026, 10, 10, 6, 58);
    const device = clockIn(instant, undefined);
    expect(clockIn(instant, "Nowhere/Land")).toEqual(device);
    expect(clockIn(instant, "")).toEqual(device);
    const d = new Date(instant);
    const pad = (n: number) => String(n).padStart(2, "0");
    expect(device).toEqual({
      date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
    });
  });
});

describe("zones", () => {
  it("knows IANA names and nothing else", () => {
    expect(isZone("Europe/Prague")).toBe(true);
    expect(isZone("UTC")).toBe(true);
    for (const bad of ["", "  ", "Nowhere/Land", undefined, null, 42]) expect(isZone(bad)).toBe(false);
    expect(zoneOrDevice("Europe/Prague")).toBe("Europe/Prague");
    expect(zoneOrDevice("Nowhere/Land")).toBeUndefined();
  });
});

describe("clockChangeText", () => {
  it("says what the command line says, for journeys and boards, back and forward", () => {
    const changes = [
      { before: "03:00", after: "02:00", minutes: -60 },
      { before: "02:00", after: "03:00", minutes: 60 },
      { before: "02:00", after: "02:30", minutes: 30 },
    ];
    for (const change of changes) {
      for (const of of ["journey", "departures"] as const) expect(clockChangeText(change, of)).toBe(cliText(change, of));
    }
    expect(clockChangeText(changes[0]!, "departures")).toBe(
      "The clocks go back from 03:00 to 02:00 during these departures, so times after the change are an hour earlier on the clock.",
    );
  });
});

describe("leaveByText", () => {
  const PRAGUE = "Europe/Prague";
  const text = (by: Date, minutes: number, date: string, zone = PRAGUE) => leaveByText(by.toISOString(), minutes * 60, zone, date);

  it("is the time so long before the deadline, to the minute one has to have left by", () => {
    expect(text(utc(2026, 10, 10, 8, 0), 28, "2026-11-10")).toBe("08:32");
    expect(text(utc(2026, 10, 10, 8, 0), 27.5, "2026-11-10")).toBe("08:32"); // 08:32:30
    expect(text(utc(2026, 10, 10, 8, 0), 0, "2026-11-10")).toBe("09:00");
  });

  it("says when that is the day before the one asked about", () => {
    expect(text(utc(2026, 10, 9, 23, 20), 30, "2026-11-10")).toBe("23:50 the day before");
    expect(text(utc(2026, 10, 9, 23, 20), 20, "2026-11-10")).toBe("00:00");
  });

  it("is right when the clocks go forward in between, and says so", () => {
    const by = utc(2026, 2, 29, 1, 30); // 03:30 in summer time, half an hour after 01:59
    expect(text(by, 20, "2026-03-29")).toBe("03:10");
    expect(text(by, 30, "2026-03-29")).toBe("03:00");
    expect(text(by, 31, "2026-03-29")).toBe("01:59, before the clocks go forward");
  });

  it("says which of the two 02:45s it is when the clocks go back", () => {
    const by = utc(2026, 9, 25, 2, 30); // 03:30 in winter time
    expect(text(by, 20, "2026-10-25")).toBe("03:10");
    expect(text(by, 45, "2026-10-25")).toBe("02:45, after the clocks go back");
    expect(text(by, 105, "2026-10-25")).toBe("02:45, before the clocks go back");
    // There by the first 02:50: both are before the change, but the clock shows 02:30 again.
    expect(text(utc(2026, 9, 25, 0, 50), 20, "2026-10-25")).toBe("02:30, before the clocks go back");
    expect(text(utc(2026, 9, 25, 0, 50), 60, "2026-10-25")).toBe("01:50");
  });

  it("says nothing rather than a time in another zone", () => {
    expect(text(utc(2026, 10, 10, 8, 0), 28, "2026-11-10", "Mars/Olympus")).toBeUndefined();
  });
});

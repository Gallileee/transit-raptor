/**
 * web/clock.js: the pages read the device's clock in the feed's zone, so a phone set to another
 * zone still fills in Prague's today and now. Instants are UTC (Date.UTC), the same on any machine.
 */
import { describe, expect, it } from "vitest";
import { clockChangeText as cliText } from "../src/format.js";
import { clockChangeText, clockIn, isZone, zoneOrDevice } from "../web/clock.js";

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

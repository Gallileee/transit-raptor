/**
 * The two nights a year the clocks change. A service day starts at "noon minus 12 hours", so on
 * those days the timetable's hours before the change are not the clock's: on 25 Oct 2026 in
 * Prague the timetable's 01:30 is 02:30 by the clock (summer time, before it goes back), on
 * 29 Mar its 01:30 is 00:30. Times are shown and read as the clock shows them, and the night
 * trips of the day before are moved by that day's real length (23 or 25 hours), not 24.
 *
 * Every clock here is a UTC instant, so the tests mean the same on any machine.
 */
import { appendFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { clockChangeText } from "../src/format.js";
import type { LiveDeparture, LiveQuery, Realtime } from "../src/realtime.js";
import { Planner } from "../src/service.js";
import { leaveByText } from "../web/clock.js";
import { clockChangeBetween, clockFor, clockSeconds, deadline, formatClock, formatDate, instantOf, parseClock, parseDate, serviceDayLength } from "../src/time.js";

const PRAGUE = "Europe/Prague";
const MINI = join(import.meta.dirname, "fixtures", "mini");
const h = (hours: number) => Math.round(hours * 3600);
const utc = (...parts: [number, number, number, number?, number?]) => new Date(Date.UTC(...parts));

/** A live source that answers nothing and remembers what it was asked. */
class FakeRealtime implements Realtime {
  asked: LiveQuery[] = [];
  departures(query: LiveQuery) {
    this.asked.push(query);
    return Promise.resolve(new Map<string, LiveDeparture>());
  }
}

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/**
 * The test feed in Prague's zone, running every day of 2026, with two more trips of bus 905
 * from Alpha over Charlie to Delta: EARLY at the timetable's 01:30-02:10 and NIGHT at
 * 26:40-27:40 (a night bus of the day before, past the next morning's change).
 */
function pragueAllYear(): string {
  const dir = mkdtempSync(join(tmpdir(), "transit-raptor-dst-"));
  dirs.push(dir);
  cpSync(MINI, dir, { recursive: true });
  writeFileSync(join(dir, "agency.txt"), `agency_id,agency_name,agency_url,agency_timezone\n99,PID,https://pid.cz,${PRAGUE}\n`);
  writeFileSync(
    join(dir, "calendar.txt"),
    "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWK,1,1,1,1,1,1,1,20260101,20261231\n",
  );
  appendFileSync(join(dir, "trips.txt"), 'L5,WK,EARLY,"Delta, Náměstí",,\nL5,WK,NIGHT,"Delta, Náměstí",,\n');
  appendFileSync(
    join(dir, "stop_times.txt"),
    [
      "EARLY,01:30:00,01:30:00,A,1,0,0,",
      "EARLY,01:50:00,01:50:00,C,2,0,0,",
      "EARLY,02:10:00,02:10:00,D,3,0,0,",
      "NIGHT,26:40:00,26:40:00,A,1,0,0,",
      "NIGHT,27:10:00,27:10:00,C,2,0,0,",
      "NIGHT,27:40:00,27:40:00,D,3,0,0,",
      "",
    ].join("\n"),
  );
  return dir;
}

describe("a service day's length", () => {
  it("is 24 hours, but 23 before the clocks go forward and 25 before they go back", () => {
    expect(serviceDayLength(parseDate("2026-11-10"), PRAGUE)).toBe(86_400);
    expect(serviceDayLength(parseDate("2026-03-28"), PRAGUE)).toBe(82_800);
    expect(serviceDayLength(parseDate("2026-03-29"), PRAGUE)).toBe(86_400);
    expect(serviceDayLength(parseDate("2026-10-24"), PRAGUE)).toBe(90_000);
    expect(serviceDayLength(parseDate("2026-10-31"), "America/New_York")).toBe(90_000); // 1 Nov there
    expect(serviceDayLength(parseDate("2026-10-24"), "UTC")).toBe(86_400);
  });
});

describe("times shown as the clock reads them", () => {
  it("are the timetable's own on an ordinary day", () => {
    const date = parseDate("2026-11-10");
    const clock = clockFor(date, PRAGUE);
    for (const seconds of [-h(1), -1, 0, 59, h(8) + 5 * 60 + 59, h(23.99), h(24), h(24) + 20 * 60, h(47.5)]) {
      expect(clock(seconds)).toBe(formatClock(seconds));
    }
    expect(clockFor(parseDate("2026-07-01"), "America/New_York")(h(8))).toBe("08:00");
  });

  it("go back over the repeated hour on the night the clocks go back", () => {
    const clock = clockFor(parseDate("2026-10-25"), PRAGUE);
    // The day starts at 01:00 by the clock; 02:00-03:00 comes twice, in summer and in winter time.
    expect([0, 1.5, 2.5, 3, 8].map((x) => clock(h(x)))).toEqual(["01:00", "02:30", "02:30", "03:00", "08:00"]);
    expect(clock(h(24) + 20 * 60)).toBe("00:20 (+1)");
  });

  it("skip the missing hour on the night the clocks go forward", () => {
    const clock = clockFor(parseDate("2026-03-29"), PRAGUE);
    // The day starts at 23:00 the evening before; 02:00-03:00 never shows.
    expect([0, 1.5, 2.5, 3, 8].map((x) => clock(h(x)))).toEqual(["23:00 (-1)", "00:30", "01:30", "03:00", "08:00"]);
  });

  it("are right past midnight the evening before a change", () => {
    // 24 Oct's timetable goes on into the night of the 25th, over the change.
    expect([25.5, 26.5, 27.5].map((x) => clockFor(parseDate("2026-10-24"), PRAGUE)(h(x)))).toEqual([
      "01:30 (+1)",
      "02:30 (+1)",
      "02:30 (+1)",
    ]);
    expect([25.5, 26.5].map((x) => clockFor(parseDate("2026-03-28"), PRAGUE)(h(x)))).toEqual(["01:30 (+1)", "03:30 (+1)"]);
  });

  it("are right back before the day after a change", () => {
    // 26 Oct's timetable 23 hours before its start is 02:00 summer time on the 25th.
    expect(clockFor(parseDate("2026-10-26"), PRAGUE)(-h(23))).toBe("02:00 (-1)");
    expect(clockFor(parseDate("2026-10-26"), PRAGUE)(h(8))).toBe("08:00");
  });
});

describe("times read off the clock", () => {
  const at = (date: string, clock: string, zone = PRAGUE) => {
    const [hh, mm] = clock.split(":").map(Number);
    return clockSeconds(parseDate(date), h(hh!) + mm! * 60, zone) / 3600;
  };

  it("are the timetable's own on an ordinary day, past 24:00 too", () => {
    expect(at("2026-11-10", "08:05")).toBeCloseTo(8 + 5 / 60);
    expect(at("2026-11-10", "00:00")).toBe(0);
    expect(at("2026-11-10", "24:05")).toBeCloseTo(24 + 5 / 60);
    expect(at("2026-07-01", "08:00", "America/New_York")).toBe(8);
  });

  it("take the first of a time the clock shows twice", () => {
    // 02:30 on 25 Oct: first in summer time (00:30 UTC), the timetable's 01:30.
    expect(at("2026-10-25", "02:30")).toBe(1.5);
    expect(at("2026-10-25", "03:00")).toBe(3);
    expect(at("2026-10-25", "00:30")).toBe(-0.5); // before the day's 01:00 start
    expect(at("2026-10-24", "26:30")).toBe(26.5); // the same night, as the day before's hours
    expect(at("2026-10-24", "27:30")).toBe(28.5); // 03:30 in winter time
  });

  it("take a time the clock skips as the hour after the change", () => {
    // 02:30 on 29 Mar doesn't exist: 03:30 summer time, as JavaScript's Date reads it.
    expect(at("2026-03-29", "02:30")).toBe(3.5);
    expect(at("2026-03-29", "00:30")).toBe(1.5);
    expect(at("2026-03-29", "03:00")).toBe(3);
  });

  it("come back as they were typed, for every minute the clock shows", () => {
    for (const date of ["2026-10-25", "2026-03-29", "2026-10-24", "2026-03-28"]) {
      const day = parseDate(date);
      const clock = clockFor(day, PRAGUE);
      for (let minute = 0; minute < 24 * 60; minute += 10) {
        const typed = minute * 60;
        if (date === "2026-03-29" && typed >= h(2) && typed < h(3)) continue; // never on the clock
        expect(clock(clockSeconds(day, typed, PRAGUE))).toBe(formatClock(typed));
      }
    }
  });
});

describe("a clock change during a journey", () => {
  const change = (date: string, from: number, to: number, zone = PRAGUE) =>
    clockChangeBetween(parseDate(date), h(from), h(to), zone);

  it("is found when the clocks go back, with the hour they go back from and to", () => {
    // The timetable's 01:30-02:10 on 25 Oct: 02:30 summer time to 02:10 winter time.
    expect(change("2026-10-25", 1.5, 2 + 10 / 60)).toEqual({ at: h(2), before: "03:00", after: "02:00", minutes: -60 });
  });

  it("is found when the clocks go forward", () => {
    // The timetable's 02:50-03:10 on 29 Mar: 01:50 to 03:10 by the clock.
    expect(change("2026-03-29", 2 + 50 / 60, 3 + 10 / 60)).toEqual({ at: h(3), before: "02:00", after: "03:00", minutes: 60 });
  });

  it("is found for the day before's night bus, past its 24:00", () => {
    expect(change("2026-10-24", 26 + 40 / 60, 27 + 40 / 60)).toEqual({ at: h(27), before: "03:00", after: "02:00", minutes: -60 });
  });

  it("reads 00:00 where the clocks change at midnight", () => {
    // Santiago goes from 23:59:59 to 01:00 on 6 Sep 2026: 5 Sep's 24:00.
    expect(change("2026-09-05", 23.5, 24.5, "America/Santiago")).toEqual({ at: h(24), before: "00:00", after: "01:00", minutes: 60 });
  });

  it("isn't there for a journey that ends or starts at the change", () => {
    expect(change("2026-10-25", 0, 2)).toBeUndefined();
    expect(change("2026-10-25", 2, 3)).toBeUndefined();
  });

  it("isn't there on an ordinary day, or where the clocks never change", () => {
    expect(change("2026-11-10", 0, 30)).toBeUndefined();
    expect(change("2026-10-24", 8, 24)).toBeUndefined();
    expect(change("2026-10-25", 0, 30, "UTC")).toBeUndefined();
    expect(change("2026-10-25", 0, 30, "Asia/Tokyo")).toBeUndefined();
  });
});

describe("a planner on the nights the clocks change", () => {
  const feed = pragueAllYear();
  const planner = new Planner(feed, () => utc(2026, 10, 10, 12));

  it("shows the clock's times when they go back, and the day before's night bus at its real hour", async () => {
    // 02:00 is first summer time: 00:00 UTC.
    const answer = await planner.plan({ from: "Alpha", to: "Delta", date: "2026-10-25", time: "02:00", window: 15 });
    expect(answer.time).toBe("02:00");
    const trips = answer.journeys.map((j) => [j.departure, j.arrival, j.minutes]);
    // EARLY leaves at 02:30 summer time and arrives at 02:10 winter time, 40 minutes later.
    // NIGHT (the 24th's 26:40) leaves 02:40 summer time: 00:40 UTC, not an hour later.
    expect(trips).toEqual([["02:30", "02:10", 40]]);
    // Its ride, and Charlie on the way at the timetable's 01:50: 02:50, still summer time.
    const early = answer.journeys[0]!.legs[0]!;
    expect(early.kind === "ride" && [early.departure, early.arrival, early.passed.map((s) => s.arrival)]).toEqual([
      "02:30",
      "02:10",
      ["02:50"],
    ]);
    const later = await planner.plan({ from: "Alpha", to: "Delta", date: "2026-10-25", time: "02:35", window: 0 });
    expect(later.journeys.map((j) => [j.departure, j.arrival, j.minutes])).toEqual([["02:40", "02:40", 60]]);
    const ride = later.journeys[0]!.legs[0]!;
    expect(ride.kind === "ride" && ride.passed.map((s) => s.arrival)).toEqual(["02:10"]);
  });

  it("says which journeys the clocks change during", async () => {
    const back = await planner.plan({ from: "Alpha", to: "Delta", date: "2026-10-25", time: "02:00", window: 15 });
    const early = back.journeys.find((j) => j.departure === "02:30" && j.arrival === "02:10");
    expect(early?.clockChange).toEqual({ before: "03:00", after: "02:00", minutes: -60 });
    const day = await planner.plan({ from: "Alpha", to: "Delta", date: "2026-10-24", time: "08:00", window: 0 });
    expect(day.journeys.length).toBeGreaterThan(0);
    for (const journey of day.journeys) expect(journey.clockChange).toBeNull();
  });

  it("counts the board's minutes over the repeated hour", async () => {
    const board = await planner.departures({ stop: "Alpha", date: "2026-10-25", time: "02:00", limit: 2 });
    expect(board.at).toBe("2026-10-25T00:00:00.000Z");
    expect(board.departures.map((d) => [d.departure, d.minutes, d.line])).toEqual([
      ["02:30", 30, "905"],
      ["02:40", 40, "905"],
    ]);
    // The instants agree with the clock: 02:40 summer time is 00:40 UTC.
    expect(instantOf(parseDate("2026-10-25"), h(1) + 40 * 60, PRAGUE).toISOString()).toBe("2026-10-25T00:40:00.000Z");
  });

  it("shows the clock's times when they go forward, and the night bus after the change", async () => {
    const answer = await planner.plan({ from: "Alpha", to: "Delta", date: "2026-03-29", time: "00:00", window: 0 });
    // EARLY: the timetable's 01:30-02:10 is 00:30-01:10 by the clock (before the change).
    expect(answer.journeys.map((j) => [j.departure, j.arrival])).toEqual([["00:30", "01:10"]]);
    // NIGHT, the 28th's 26:40, is 01:40 UTC: 03:40 summer time, not the missing 02:40.
    const night = await planner.plan({ from: "Alpha", to: "Delta", date: "2026-03-29", time: "01:30", window: 0 });
    expect(night.journeys.map((j) => [j.departure, j.arrival, j.minutes])).toEqual([["03:40", "04:40", 60]]);
  });

  it("asks for live delays in the 25th hour of the day before the clocks go back", async () => {
    // 22:05 UTC on the 24th is 00:05 summer time on the 25th, whose service day starts at 01:00:
    // it is still the 24th's 24:05, inside that 25-hour day.
    const late = new Planner(feed, () => utc(2026, 9, 24, 22, 5));
    const fake = new FakeRealtime();
    late.realtime = fake;
    const answer = await late.plan({ from: "Charlie", to: "Delta", date: "2026-10-24", time: "24:05", window: 0 });
    expect(answer.journeys.map((j) => [j.departure, j.arrival])).toEqual([["00:10 (+1)", "00:30 (+1)"]]);
    expect(answer.live).toBe("on");
    expect(fake.asked.map((q) => q.from)).toEqual(["2026-10-25T00:05:00"]);
  });

  it("says when the clocks change between the board's time and its last departure", async () => {
    // 02:30 and 02:40 are both summer time; the third departure is after 03:00 goes back to 02:00.
    const two = await planner.departures({ stop: "Alpha", date: "2026-10-25", time: "02:00", limit: 2 });
    expect(two.clockChange).toBeNull();
    const three = await planner.departures({ stop: "Alpha", date: "2026-10-25", time: "02:00", limit: 3, window: 600 });
    expect(three.departures).toHaveLength(3);
    expect(three.clockChange).toEqual({ before: "03:00", after: "02:00", minutes: -60 });
    const day = await planner.departures({ stop: "Alpha", date: "2026-10-24", time: "08:00" });
    expect(day.departures.length).toBeGreaterThan(0);
    expect(day.clockChange).toBeNull();
  });

  it("reads a time the clock skips as the hour after, and says so", async () => {
    const board = await planner.departures({ stop: "Alpha", date: "2026-03-29", time: "02:30", limit: 1 });
    expect([board.time, board.at]).toEqual(["03:30", "2026-03-29T01:30:00.000Z"]);
    expect(board.departures.map((d) => [d.departure, d.minutes])).toEqual([["03:40", 10]]);
  });
});

describe("the command line on the night the clocks go back", () => {
  it("reads --time off the clock and prints the clock's times", async () => {
    const out: string[] = [];
    const io = { out: (l: string) => out.push(l), err: () => {}, now: () => utc(2026, 10, 10, 12) };
    const args = ["plan", "--gtfs", pragueAllYear(), "--from", "Alpha", "--to", "Delta", "--date", "2026-10-25"];
    expect(await main([...args, "--time", "02:35", "--window", "0", "--no-cache"], io)).toBe(0);
    expect(out.join("\n").split("\n").slice(1, 5)).toEqual([
      "",
      "02:40 -> 02:40  (60 min, direct)",
      "  The clocks go back from 03:00 to 02:00 during this journey, so it takes an hour longer than its times suggest.",
      "  02:40–02:40  bus 905 towards Delta, Náměstí: Alpha -> Delta, Náměstí (2 stops)",
    ]);
  });

  it("says under a journey that the clocks go back during it", async () => {
    const out: string[] = [];
    const io = { out: (l: string) => out.push(l), err: () => {}, now: () => utc(2026, 10, 10, 12) };
    const args = ["plan", "--gtfs", pragueAllYear(), "--from", "Alpha", "--to", "Delta", "--date", "2026-10-25"];
    expect(await main([...args, "--time", "02:00", "--window", "15", "--no-cache"], io)).toBe(0);
    expect(out.join("\n").split("\n").slice(1, 4)).toEqual([
      "",
      "02:30 -> 02:10  (40 min, direct)",
      "  The clocks go back from 03:00 to 02:00 during this journey, so it takes an hour longer than its times suggest.",
    ]);
  });

  it("says on a departures list that the clocks go back during it", async () => {
    const out: string[] = [];
    const io = { out: (l: string) => out.push(l), err: () => {}, now: () => utc(2026, 10, 10, 12) };
    const args = ["departures", "--gtfs", pragueAllYear(), "--stop", "Alpha", "--date", "2026-10-25", "--time", "02:00"];
    expect(await main([...args, "--limit", "3", "--window", "600", "--no-cache"], io)).toBe(0);
    expect(out.slice(0, 2)).toEqual([
      "Departures from Alpha, 2026-10-25 02:00",
      "The clocks go back from 03:00 to 02:00 during these departures, so times after the change are an hour earlier on the clock.",
    ]);
    out.length = 0;
    expect(await main([...args, "--limit", "2", "--no-cache"], io)).toBe(0);
    expect(out.join("\n")).not.toContain("clocks");
  });
});

describe("the sentence about a clock change", () => {
  it("says forward and less, or other amounts than an hour", () => {
    expect(clockChangeText({ before: "02:00", after: "03:00", minutes: 60 }, "journey")).toBe(
      "The clocks go forward from 02:00 to 03:00 during this journey, so it takes an hour less than its times suggest.",
    );
    expect(clockChangeText({ before: "02:30", after: "02:00", minutes: -30 }, "departures")).toBe(
      "The clocks go back from 02:30 to 02:00 during these departures, so times after the change are 30 minutes earlier on the clock.",
    );
    expect(clockChangeText({ before: "02:00", after: "03:00", minutes: 60 }, "departures")).toBe(
      "The clocks go forward from 02:00 to 03:00 during these departures, so times after the change are an hour later on the clock.",
    );
  });
});

describe("deadline", () => {
  it("puts the first three hours of a date on the service day before, on clock-change nights too", () => {
    const at = (date: string, time: string) => {
      const found = deadline(parseDate(date), parseClock(time), PRAGUE);
      return `${formatDate(found.date)} ${clockFor(found.date, PRAGUE)(found.at)}`;
    };
    expect(at("2026-11-11", "00:20")).toBe("2026-11-10 00:20 (+1)");
    expect(at("2026-11-11", "03:00")).toBe("2026-11-11 03:00");
    expect(at("2026-10-25", "00:30")).toBe("2026-10-24 00:30 (+1)");
    expect(at("2026-03-29", "01:30")).toBe("2026-03-28 01:30 (+1)");
  });
});

describe("when to leave to be there by a time (Reach)", () => {
  const leaveBy = async (date: string, time: string) => {
    const planner = new Planner(pragueAllYear());
    const { at, feed, stops } = await planner.reach({ to: "delta", date, time, window: 0, within: 120 });
    const alpha = Math.min(...stops.filter((s) => s.name === "Alpha").map((s) => s.typical));
    const { journeys } = await planner.plan({ from: "alpha", to: "delta", date, time, arriveBy: true, window: 0 });
    return { at, text: leaveByText(at, alpha, feed.timeZone, date), departure: journeys.at(-1)!.departure };
  };

  it("is when the last journey leaves the night the clocks go back", async () => {
    // The bus of 24 Oct at 26:40, there at 27:40: 02:40 in summer time to 02:40 in winter time.
    expect(await leaveBy("2026-10-25", "03:00")).toEqual({
      at: "2026-10-25T02:00:00.000Z",
      text: "02:40, before the clocks go back",
      departure: "02:40",
    });
  });

  it("is when the last journey leaves the night they go forward", async () => {
    // 29 Mar's own 01:30 is 00:30 by the clock; the next bus is there at 04:40.
    expect(await leaveBy("2026-03-29", "03:30")).toEqual({
      at: "2026-03-29T01:30:00.000Z",
      text: "00:30, before the clocks go forward",
      departure: "00:30",
    });
    expect(await leaveBy("2026-03-29", "05:00")).toMatchObject({ text: "03:40", departure: "03:40" });
  });
});

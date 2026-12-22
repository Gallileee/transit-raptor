/**
 * The journeys before and after the ones an answer shows (`earlier`, `later`), on the test feed:
 * the same timetable on Mon 9, Tue 10 and Wed 11 Nov 2026. Alpha -> Delta worth taking each day:
 * 08:00 via Bravo, 08:05 direct, 08:10 via Bravo, 23:55 night bus.
 */
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { earlierJourneys, laterJourneys } from "../src/around.js";
import { departureTimes, Search } from "../src/raptor.js";
import { type LiveDeparture, liveKey } from "../src/realtime.js";
import { Planner, type PlanRequest } from "../src/service.js";
import { DAY, formatClock, parseDate } from "../src/time.js";
import { buildTimetable } from "../src/timetable.js";

const MINI = join(import.meta.dirname, "fixtures", "mini");
const now = () => new Date(2026, 10, 10, 7, 58);
const base = { from: "alpha", to: "delta", date: "2026-11-10", time: "08:00", window: 0 };

const planner = new Planner(MINI, now, 3);
const ask = async (more: Partial<PlanRequest> = {}, by = planner) => {
  const answer = await by.plan({ ...base, ...more });
  return { answer, list: answer.journeys.map((j) => `${j.departure}->${j.arrival} ${j.transfers}${j.added ? ` ${j.added}` : ""}`) };
};

/** A planner on a copy of the test feed with one file (and stop_times.txt) changed. */
async function withFeed(file: string, change: (text: string) => string, use: (p: Planner) => Promise<void>, times = (text: string) => text) {
  const dir = await mkdtemp(join(tmpdir(), "raptor-"));
  try {
    await cp(MINI, dir, { recursive: true });
    for (const [name, edit] of [[file, change], ["stop_times.txt", times]] as const) {
      await writeFile(join(dir, name), edit(await readFile(join(dir, name), "utf8")));
    }
    await use(new Planner(dir, now, 3));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("earlier and later journeys", () => {
  it("add the next three worth taking, by departure", async () => {
    expect((await ask()).list).toEqual(["08:05->08:30 0", "08:00->08:15 1"]);
    const later = await ask({ later: 1 });
    expect(later.list).toEqual(["08:00->08:15 1", "08:05->08:30 0", "08:10->08:25 1 later", "23:55->00:30 (+1) 0 later", "08:00 (+1)->08:15 (+1) 1 later"]);
    expect(later.answer.ends).toEqual({ earlier: null, later: null });
    expect((await ask({ earlier: 1 })).list.slice(0, 3)).toEqual([
      "08:05 (-1)->08:30 (-1) 0 earlier",
      "08:10 (-1)->08:25 (-1) 1 earlier",
      "23:55 (-1)->00:30 0 earlier",
    ]);
  });

  it("add the ones between those shown that the short answer left out, on top of the three", async () => {
    // The express leaves at 08:11: shown are 08:00 with a change and 08:11 direct, not 08:10.
    await withFeed("stop_times.txt", (text) => text.replace("L3express,08:05:00,08:05:00", "L3express,08:11:00,08:11:00"), async (other) => {
      expect((await ask({}, other)).list).toEqual(["08:11->08:30 0", "08:00->08:15 1"]);
      const { list } = await ask({ later: 1 }, other);
      expect(list.map((l) => l.split("->")[0])).toEqual(["08:00", "08:10", "08:11", "23:55", "08:00 (+1)", "08:10 (+1)"]);
      const back = await ask({ time: "08:30", arriveBy: true, earlier: 1 }, other);
      expect(back.list.map((l) => l.split("->")[0])).toEqual(["23:55 (-1)", "08:00", "08:10", "08:11"]);
    });
  });

  it("don't stop between two that leave in the same minute", async () => {
    // At 08:10 one via Bravo is there at 08:25, and the express now leaves 30 s after it.
    await withFeed("stop_times.txt", (text) => text.replace("L3express,08:05:00,08:05:00", "L3express,08:10:30,08:10:30"), async (other) => {
      const wednesday = { date: "2026-11-11", time: "08:05", maxTransfers: 1 };
      const shown = async (more: object) => (await ask({ ...wednesday, ...more }, other)).list.map((l) => l.split("->")[0]);
      // Before 08:05: 08:00, 23:55 and, as the third, the two of 08:10 the day before.
      expect(await shown({ earlier: 1 })).toEqual(["08:10 (-1)", "08:10 (-1)", "23:55 (-1)", "08:00", "08:10", "08:10"]);
    });
  });

  it("go past the times walking is faster, where one can walk all the way", async () => {
    // Bravo to Bravo Gate is a minute on foot, or half of one by bus, at 12:00 and 13:00.
    const bus = "\nW1,12:00:00,12:00:00,B1,1,0,0,\nW1,12:00:30,12:00:30,G,2,0,0,\nW2,13:00:00,13:00:00,B1,1,0,0,\nW2,13:00:30,13:00:30,G,2,0,0,\n";
    await withFeed("trips.txt", (text) => `${text.trimEnd()}\nL8,WK,W1,Gate,,\nL8,WK,W2,Gate,,\n`, async (other) => {
      const walk = { from: "bravo", to: "bravo gate", time: "09:00" };
      const { answer, list } = await ask(walk, other);
      expect([list, answer.walk]).toEqual([[], { minutes: 1 }]); // setting off now, one is there on foot long before
      const brief = async (more: object) => (await ask({ ...walk, ...more }, other)).list.map((l) => l.split("->")[0]);
      expect(await brief({ later: 1 })).toEqual(["12:00", "13:00", "12:00 (+1)"]);
      expect(await brief({ earlier: 1 })).toEqual(["12:00 (-1)", "13:00 (-1)"]);
      expect(await brief({ window: 240, list: true })).toEqual(["12:00", "13:00"]);
      expect(await brief({ time: "12:30", arriveBy: true, window: 60, later: 1 })).toEqual(["12:00", "13:00", "12:00 (+1)", "13:00 (+1)"]);
    }, (text) => text.trimEnd() + bus);
    expect((await ask()).answer.walk).toBeNull();
  });

  it("stop after so much work, and say so", async () => {
    const short = new Planner(MINI, now, 3);
    short.lookFor = -1;
    const { answer, list } = await ask({ later: 1 }, short);
    expect(list).toHaveLength(2);
    expect(answer.ends).toEqual({ earlier: null, later: { reason: "time", date: "2026-11-10" } });
  });

  it("don't keep one that the next date's timetable beats", async () => {
    // A bus of each date's own at 00:02, there at 00:20: before the one that leaves at 23:55.
    const early = "\nL3holiday,00:02:00,00:02:00,A,10,0,0,\nL3holiday,00:20:00,00:20:00,D,30,0,0,\n";
    const times = (text: string) => text.replace(/L3holiday[^\n]*\n/g, "") + early;
    await withFeed("trips.txt", (text) => text.replace("L3,EXTRA,L3holiday", "L3,WK,L3holiday"), async (other) => {
      const { list } = await ask({ later: 1 }, other);
      expect(list).toContain("00:02 (+1)->00:20 (+1) 0 later");
      expect(list.some((l) => l.startsWith("23:55"))).toBe(false);
    }, times);
  });

  it("leave out useless detours in the short answer only", async () => {
    const { feed } = await planner.load(parseDate("2026-11-10"));
    const at = (h: number, m: number) => h * 3600 + m * 60;
    // Direct, 07:59 -> 10:00, where 08:00 with a change is there at 08:15; no other direct one.
    const slow = feed.trips.find((t) => t.id === "L3slow")!;
    const trips = [
      ...feed.trips.filter((t) => !t.id.startsWith("L3")),
      { ...slow, departures: Int32Array.of(at(7, 59), at(9, 0), at(10, 0)), arrivals: Int32Array.of(at(7, 59), at(9, 0), at(10, 0)) },
    ];
    const tt = buildTimetable({ ...feed, trips });
    const query = { from: [feed.stopById.get("A")!], to: [feed.stopById.get("D")!], maxTransfers: 4 };
    const brief = (short: boolean) => [
      [...laterJourneys(tt, query, at(7, 0), at(9, 0), short)].flatMap((j) => (j ? [formatClock(j.departure)] : [])),
      [...earlierJourneys(tt, query, at(7, 0), at(9, 0), short)].flatMap((j) => (j ? [formatClock(j.departure)] : [])),
    ];
    expect(brief(false)).toEqual([["07:59", "08:00", "08:10"], ["08:10", "08:00", "07:59"]]);
    expect(brief(true)).toEqual([["08:00", "08:10"], ["08:10", "08:00"]]);
  });

  it("each step keeps what was shown and adds to its own side", async () => {
    const one = (await ask({ earlier: 1, later: 1 })).list;
    const two = (await ask({ earlier: 2, later: 1 })).list;
    expect(two.slice(-one.length)).toEqual(one);
    expect(two).toHaveLength(one.length + 1); // Monday has only one more
  });

  it("stop at the end of the day next to the one asked about, and say so", async () => {
    const { answer, list } = await ask({ earlier: 2, later: 2 });
    expect(answer.ends).toEqual({ earlier: { reason: "day", date: "2026-11-09" }, later: { reason: "day", date: "2026-11-11" } });
    expect(list.at(-1)).toBe("23:55 (+1)->00:30 (+2) 0 later");
    expect(list).toHaveLength(12); // four a day
  });

  it("stop where the timetable does", async () => {
    expect((await ask({ date: "2026-11-30", later: 1 })).answer.ends.later).toEqual({ reason: "timetable", date: "2026-11-30" });
    expect((await ask({ date: "2026-11-02", earlier: 1 })).answer.ends.earlier).toEqual({ reason: "timetable", date: "2026-11-02" });
    // Its last night's buses still run after midnight.
    const night = { from: "charlie", date: "2026-11-30", maxTransfers: 0 };
    expect((await ask({ ...night, time: "08:20", later: 1 })).list).toEqual(["08:20->08:40 0", "00:10 (+1)->00:30 (+1) 0 later"]);
    expect((await ask({ ...night, time: "25:00", earlier: 1 })).list.at(-1)).toBe("00:10 (+1)->00:30 (+1) 0 earlier");
    // Beyond it, only that way back in is open.
    expect((await ask({ date: "2026-12-01", earlier: 1, later: 1 })).answer).toMatchObject({
      ends: { later: { reason: "timetable", date: "2026-11-30" } },
      journeys: [{ departure: "08:05 (-1)" }, { departure: "08:10 (-1)" }, { departure: "23:55 (-1)" }],
    });
  });

  it("find something where the search itself found nothing", async () => {
    const none = await ask({ from: "charlie", to: "echo", time: "10:00" });
    expect([none.list, none.answer.ends]).toEqual([[], { earlier: null, later: null }]);
    const { list } = await ask({ from: "charlie", to: "echo", time: "10:00", earlier: 1, later: 1 });
    expect(list).toEqual(["08:23 (-1)->08:40 (-1) 1 earlier", "08:23->08:40 1 earlier", "08:23 (+1)->08:40 (+1) 1 later"]);
    const unreachable = await ask({ from: "echo", to: "alpha", earlier: 1, later: 1 });
    expect([unreachable.list, unreachable.answer.ends.later?.reason]).toEqual([[], "day"]);
  });

  it("arriving by a time: later ones say they miss it", async () => {
    const { answer, list } = await ask({ time: "08:24", arriveBy: true, earlier: 1, later: 1 });
    expect(list.filter((l) => !l.includes("("))).toEqual(["08:00->08:15 1", "08:05->08:30 0 later", "08:10->08:25 1 later"]);
    expect(answer.journeys.filter((j) => j.missesDeadline).map((j) => j.departure)).toEqual(["08:05", "08:10", "23:55"]);
    expect(answer.journeys.filter((j) => j.added === "earlier")).toHaveLength(3);
  });

  it("have left or not by their own day", async () => {
    const { answer } = await ask({ earlier: 1, later: 1 });
    expect(answer.journeys.map((j) => j.left)).toEqual([true, true, true, false, false, false, false, false]);
  });

  it("keep to step-free vehicles", async () => {
    const { list } = await ask({ stepFree: true, earlier: 1, later: 1 });
    expect(list.length).toBeGreaterThan(2);
    expect(list.every((l) => l.includes(" 0"))).toBe(true); // tram 1 takes no wheelchairs
  });

  it("go around a trip cancelled today, not tomorrow's run of it", async () => {
    const live = new Planner(MINI, now, 3);
    const known = new Map<string, LiveDeparture>([[liveKey("L1a", "A"), { delay: 0, canceled: true, atStop: false, platform: null }]]);
    live.realtime = { departures: async () => known };
    const { answer, list } = await ask({ later: 2 }, live);
    expect(answer.avoided.map((a) => a.departure)).toEqual(["08:00"]);
    expect(list.filter((l) => l.startsWith("08:00"))).toEqual(["08:00 (+1)->08:15 (+1) 1 later"]);
    expect(answer.live).toBe("on");
  });

  it.each([{ earlier: -1 }, { later: 11 }, { later: 1.5 }, { earlier: NaN }])("refuse %j", async (steps) => {
    await expect(ask(steps)).rejects.toThrow(/must be a whole number from 0 to 10/);
  });

  // Every pair of stops, against every departure of the three days searched one by one.
  it.each([
    { list: true, arriveBy: false },
    { list: true, arriveBy: true },
    { list: false, arriveBy: false },
    { list: false, arriveBy: true },
  ])("equal a search from every departure: %j", async (mode) => {
    const days = await Promise.all(["2026-11-09", "2026-11-10", "2026-11-11"].map((d) => planner.load(parseDate(d))));
    const names = [...new Set(days[1]!.feed.stops.filter((s) => s.locationType === 0).map((s) => s.name))];
    const stops = (name: string) => (days[1]!.index.find(name) as { stops: number[] }).stops;
    type Triple = [number, number, number];
    const beats = (a: Triple, b: Triple) => a[0] >= b[0] && a[1] <= b[1] && a[2] <= b[2] && String(a) !== String(b);
    let compared = 0;
    for (const from of names) {
      for (const to of names) {
        if (from === to) continue;
        const all = new Map<string, Triple>();
        days.forEach(({ timetable }, i) => {
          const query = { from: stops(from), to: stops(to), maxTransfers: 4, departAt: 0, window: DAY - 1 };
          for (const t of departureTimes(timetable, query)) {
            const search = new Search(timetable, query); // its own labels: nothing kept between runs
            for (const j of search.run(t)) {
              const triple: Triple = [j.departure + (i - 1) * DAY, j.arrival + (i - 1) * DAY, j.transfers];
              if (j.departure < DAY) all.set(String(triple), triple);
            }
          }
        });
        const worth = [...all.values()].filter((j) => ![...all.values()].some((o) => beats(o, j)));
        const seconds = (clock: string) => {
          const [, h, m, d = "0"] = /^(\d+):(\d+)(?: \(([+-]\d)\))?$/.exec(clock)!;
          return Number(h) * 3600 + Number(m) * 60 + Number(d) * DAY;
        };
        const minute = (j: Triple) => `${Math.floor(j[0] / 60)} ${Math.floor(j[1] / 60)} ${j[2]}`;
        for (const time of ["07:00", "08:16", "12:00"]) {
          const request = { from, to, time, window: 30, ...mode };
          const shown = (await ask({ ...request, earlier: 10, later: 10 })).answer.journeys;
          const got = shown.map((j) => minute([seconds(j.departure), seconds(j.arrival), j.transfers]));
          expect(new Set(got).size, `${from} -> ${to} twice`).toBe(got.length);
          const expected = worth.map(minute);
          // Only the search's own may not be: with nothing in the window, it takes the first to leave.
          const extra = got.filter((g, i) => shown[i]!.added && !expected.includes(g));
          expect(extra, `${from} -> ${to} ${time}`).toEqual([]);
          // The short answer leaves out useless detours.
          if (mode.list) expect(expected.filter((e) => !got.includes(e)), `${from} -> ${to} ${time}`).toEqual([]);
          compared += got.length;
        }
      }
    }
    expect(compared).toBeGreaterThan(200);
  });
});

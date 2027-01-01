/** How far one gets: the API's answer, and the page's times between the stops (web/reach-field.js). */
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAppServer } from "../src/server.js";
import { Planner } from "../src/service.js";
import { normalize } from "../src/stops.js";
import { BANDS, bandOf, later, meetingPlaces, nameKey, paint, prepare, tileTimes, timeAt } from "../web/reach-field.js";

const MINI = join(import.meta.dirname, "fixtures", "mini");
const planner = new Planner(MINI, () => new Date(2026, 10, 10, 7, 58));
const AT = { from: "alpha", date: "2026-11-10", time: "08:00" };

describe("Planner.reach", () => {
  it("gives the time to every stop reached, setting off at one minute", async () => {
    const answer = await planner.reach({ ...AT, window: 0, within: 40 });
    expect(answer).toMatchObject({ from: "Alpha", date: "2026-11-10", time: "08:00", window: 0, within: 40, stepFree: false });
    const minutes = Object.fromEntries(answer.stops.map((s) => [s.id, [s.best, s.typical, s.worst].map((t) => t! / 60)]));
    // Tram 1 to B1 08:05, on foot to B2, bus 200 at D 08:15; line 9 from C at 08:20 to F1, on foot to F2, line 10 to E.
    expect(minutes).toMatchObject({ A: [0, 0, 0], B1: [5, 5, 5], C: [10, 10, 10], D: [15, 15, 15], F1: [25, 25, 25], F2: [29, 29, 29], E: [40, 40, 40] });
    expect(answer.stops.find((s) => s.id === "D")).toMatchObject({ name: "Delta, Náměstí", lat: 50.03, lon: 14 });
    expect(answer.walk.minutes).toBe(15);
    expect(answer.walk.metresPerMinute).toBeCloseTo((1.2 / 1.3) * 60, 5);
    expect(answer.feed).toEqual(await planner.feed());
  });

  it("over a window tells the usual time from the best and the worst", async () => {
    // Setting off 08:00-08:10, trams at 08:00 and 08:10: at B1 at 08:05 or 08:15.
    const { stops } = await planner.reach({ ...AT, window: 11, within: 60 });
    expect(stops.find((s) => s.id === "B1")).toMatchObject({ best: 5 * 60, typical: 9 * 60, worst: 14 * 60 });
    // After 08:10 no more trams go: most of an hour's minutes don't get there at all.
    expect((await planner.reach({ ...AT, window: 60, within: 15 })).stops.map((s) => s.id)).toEqual(["A"]);
  });

  it("step-free leaves out what isn't", async () => {
    const { stops, stepFree } = await planner.reach({ ...AT, window: 0, within: 60, stepFree: true });
    expect(stepFree).toBe(true);
    const ids = stops.map((s) => s.id);
    expect(ids).toContain("D"); // the express takes wheelchairs
    expect(ids).not.toContain("F1"); // marked as not step-free
    expect(stops.find((s) => s.id === "C")!.best).toBe(18 * 60); // not by tram 1
  });

  it("agrees with the journeys", async () => {
    const { stops } = await planner.reach({ ...AT, window: 0, within: 120 });
    for (const to of ["Charlie", "Delta, Náměstí", "Echo", "Foxtrot North"]) {
      const { journeys } = await planner.plan({ ...AT, to, window: 0 });
      const least = Math.min(...stops.filter((s) => s.name === to).map((s) => s.typical));
      expect(least / 60, to).toBe(Math.min(...journeys.map((j) => (Number(j.arrival.slice(0, 2)) - 8) * 60 + Number(j.arrival.slice(3, 5)))));
    }
  });

  it.each([
    [{ within: 0 }, "within must be a whole number of minutes from 1 to 120"],
    [{ within: 121 }, "within must be a whole number of minutes from 1 to 120"],
    [{ within: 1.5 }, "within must be a whole number of minutes from 1 to 120"],
    [{ window: -1 }, "window must be a whole number of minutes from 0 to 120"],
    [{ window: 121 }, "window must be a whole number of minutes from 0 to 120"],
    [{ maxTransfers: 11 }, "maxTransfers must be a whole number from 0 to 10"],
    [{ from: "" }, "from or to is required"],
    [{ from: "nowhere" }, 'from: no stop called "nowhere"'],
  ])("refuses %j", async (wrong, message) => {
    await expect(planner.reach({ ...AT, ...wrong })).rejects.toThrow(message);
  });
});

describe("Planner.reach to a place", () => {
  const BY = { to: "delta", date: "2026-11-10", time: "08:15" };

  it("gives the time from every stop, from leaving it until the deadline", async () => {
    const answer = await planner.reach({ ...BY, window: 0, within: 40 });
    expect(answer).toMatchObject({ from: null, to: "Delta, Náměstí", date: "2026-11-10", time: "08:15", window: 0 });
    const minutes = Object.fromEntries(answer.stops.map((s) => [s.id, s.typical / 60]));
    // Tram 1 leaves A at 08:00 for bus 200, which is at D at 08:15.
    expect(minutes).toMatchObject({ D: 0, A: 15 });
    expect(answer.stops.map((s) => s.id)).not.toContain("E");
  });

  it("says which instant the deadline is, also when it belongs to the evening before", async () => {
    const at = async (time: string) => Date.parse((await planner.reach({ ...BY, time, window: 0 })).at);
    expect((await at("08:15")) - (await at("00:20"))).toBe((7 * 60 + 55) * 60_000);
  });

  it("agrees with the journeys by arrival", async () => {
    for (const time of ["08:15", "08:30", "09:00"]) {
      const { stops } = await planner.reach({ ...BY, time, window: 0, within: 120 });
      const { journeys } = await planner.plan({ from: "Alpha", to: "Delta", date: BY.date, time, arriveBy: true, window: 0 });
      const minute = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
      const least = Math.min(...stops.filter((s) => s.name === "Alpha").map((s) => s.typical));
      expect(least / 60, time).toBe(minute(time) - Math.max(...journeys.map((j) => minute(j.departure))));
    }
  });

  it("counts the window back from the time", async () => {
    const { stops } = await planner.reach({ ...BY, window: 5, within: 60 });
    const a = stops.filter((s) => s.name === "Alpha");
    const each = await Promise.all(["08:11", "08:12", "08:13", "08:14", "08:15"].map((time) => planner.reach({ ...BY, time, window: 0, within: 60 })));
    const times = each.map(({ stops }) => stops.find((s) => s.id === "A")?.typical ?? Infinity).sort((x, y) => x - y);
    expect(a[0]?.typical ?? Infinity).toBe(times[2]);
  });

  it("shortly after midnight goes by the evening's timetable", async () => {
    expect(await planner.reach({ ...BY, time: "00:20" })).toMatchObject({ date: "2026-11-09" });
    expect(await planner.reach({ from: "alpha", date: BY.date, time: "00:20" })).toMatchObject({ date: "2026-11-10", from: "Alpha", to: null });
  });

  it.each([
    [{ to: "" }, "from or to is required"],
    [{ from: "alpha" }, "give from or to, not both"],
    [{ to: "nowhere" }, 'to: no stop called "nowhere"'],
    [{ time: undefined }, "time is required with to"],
  ])("refuses %j", async (wrong, message) => {
    await expect(planner.reach({ ...BY, ...wrong })).rejects.toThrow(message);
  });
});

describe("GET /api/reach", () => {
  const server = createAppServer(planner);
  let base = "";
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("answers with what it was asked", async () => {
    const response = await fetch(`${base}/api/reach?from=alpha&date=2026-11-10&time=08:00&window=0&within=20&maxTransfers=0&stepFree=1`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect([body.window, body.within, body.stepFree]).toEqual([0, 20, true]);
    expect(body.stops.map((s: any) => s.id)).toEqual(["A", "C"]);
  });

  it("takes to instead of from", async () => {
    const body = (await (await fetch(`${base}/api/reach?to=delta&date=2026-11-10&time=08:15&window=0&within=20`)).json()) as any;
    expect([body.from, body.to]).toEqual([null, "Delta, Náměstí"]);
    expect(body.stops.map((s: any) => s.id)).toContain("A");
    expect((await fetch(`${base}/api/reach?from=alpha&to=delta&time=08:15`)).status).toBe(400);
  });

  it("says what is wrong", async () => {
    expect((await fetch(`${base}/api/reach?from=alpha&within=x`)).status).toBe(400);
    const response = await fetch(`${base}/api/reach?from=foxtrot`);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ suggestions: ["Foxtrot North", "Foxtrot South"] });
  });

  it("serves the page", async () => {
    for (const path of ["/reach", "/reach.js", "/reach-field.js"]) expect((await fetch(base + path)).status, path).toBe(200);
  });
});

describe("times between the stops", () => {
  const walk = { minutes: 15, metresPerMinute: 60 };
  const stop = (id: string, lat: number, lon: number, typical: number) => ({ id, name: id, lat, lon, best: typical, typical, worst: typical });
  const A = stop("A", 50, 14, 0);
  const B = stop("B", 50.02, 14, 600);
  const metres = (m: number) => m / 111_320;

  it("is the soonest stop and the walk from it, at most a quarter of an hour", () => {
    const area = prepare({ stops: [A, B], walk });
    expect(timeAt(area, 50 + metres(300), 14)).toMatchObject({ seconds: expect.closeTo(300, 0), stop: A, walk: expect.closeTo(300, 0) });
    expect(timeAt(area, 50.02 + metres(300), 14)).toMatchObject({ seconds: expect.closeTo(900, 0), stop: B });
    expect(timeAt(area, 50 + metres(890), 14)).toBeDefined();
    expect(timeAt(area, 50 + metres(910), 14)).toBeUndefined();
    // A stop close by that is reached late loses to one further away.
    expect(timeAt(prepare({ stops: [A, stop("C", 50 + metres(300), 14, 1200)], walk }), 50 + metres(300), 14)).toMatchObject({ stop: A });
  });

  it("a tile's times are those at its points, and neighbours agree on their edge", () => {
    const area = prepare({ stops: [A, B], walk });
    const [z, size, step] = [13, 256, 4];
    const pixel = (lat: number, lon: number) => {
      const s = size * 2 ** z;
      const sin = Math.sin((lat * Math.PI) / 180);
      return [((lon + 180) / 360) * s, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s] as const;
    };
    const [px, py] = pixel(50.003, 14.002);
    const [x, y] = [Math.floor(px / size), Math.floor(py / size)];
    const tile = tileTimes(area, { x, y, z }, step);
    let compared = 0;
    for (let row = 0; row < tile.width; row += 7) {
      for (let col = 0; col < tile.width; col += 7) {
        const s = size * 2 ** z;
        const lon = ((x * size + col * step) / s) * 360 - 180;
        const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y * size + row * step)) / s))) * 180) / Math.PI;
        const exact = timeAt(area, lat, lon);
        const i = row * tile.width + col;
        expect(tile.margin[i]! >= 0).toBe(exact !== undefined);
        if (!exact) continue;
        expect(tile.times[i]).toBeCloseTo(exact.seconds, 0);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(20);
    const right = tileTimes(area, { x: x + 1, y, z }, step);
    const last = size / step;
    for (let row = 0; row < tile.width; row++) expect(right.times[row * right.width]).toBe(tile.times[row * tile.width + last]);
  });

  it("paints what is within the time, by band, and nothing else", () => {
    const area = prepare({ stops: [stop("A", 0, 0, 14 * 60)], walk });
    const tile = tileTimes(area, { x: 4096, y: 4095, z: 13 }, 4); // A is at its bottom left corner; a pixel is 19.1 m, 19.1 s
    const alphas = (within: number, of = tile) => {
      const pixels = new Uint8ClampedArray(256 * 256 * 4);
      paint(of, 4, within, pixels, 256);
      return { at: (x: number) => [...pixels.slice((255 * 256 + x) * 4, (255 * 256 + x) * 4 + 4)] };
    };
    const all = alphas(90 * 60);
    expect(all.at(1).slice(0, 3)).toEqual(BANDS[0]!.color); // 14 min and a bit
    expect(all.at(20).slice(0, 3)).toEqual(BANDS[1]!.color); // 20 min
    expect(all.at(45)[3]).toBeGreaterThan(0); // 14.3 min on foot
    expect(all.at(50)[3]).toBe(0); // 15.9 min on foot: too far
    expect(alphas(20 * 60).at(15)[3]).toBeGreaterThan(0); // 18.8 min
    expect(alphas(20 * 60).at(22)[3]).toBe(0); // 21 min
    expect(alphas(5 * 60).at(1)[3]).toBe(0);
    const other = tileTimes(prepare({ stops: [stop("B", 0, 0, 40 * 60)], walk }), { x: 4096, y: 4095, z: 13 }, 4);
    expect(alphas(90 * 60, later(tile, other)).at(1).slice(0, 3)).toEqual(BANDS[2]!.color);
  });

  it("a stop's own time is what the map says there: getting off elsewhere and walking on may be sooner", () => {
    const late = stop("late", 50 + metres(600), 14, 80 * 60);
    const area = prepare({ stops: [A, late], walk });
    expect(area.places.map((s) => s.there)).toEqual([0, expect.closeTo(600, 0)]);
    expect(meetingPlaces(area, area, 5).map((p) => [p.name, Math.round(p.times[0] / 60)])).toEqual([["A", 0], ["late", 10]]);
  });

  it("just beyond a fast stop's longest walk it is the slow stop's time that counts", () => {
    // 1 px is about 24.6 m here, so the longest walk ends 36.6 px from A, where the slow stop is.
    const slow = stop("slow", 50, 14 + metres(900) / Math.cos((50 * Math.PI) / 180), 80 * 60);
    const area = prepare({ stops: [A, slow], walk });
    const [z, step] = [12, 2];
    const world = 256 * 2 ** z;
    const tile = { x: Math.floor((194 / 360) * 2 ** z), y: 0, z };
    const sin = Math.sin((50 * Math.PI) / 180);
    tile.y = Math.floor((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 2 ** z);
    const { width, times, margin } = tileTimes(area, tile, step);
    let compared = 0;
    for (let row = 0; row < width; row++) {
      for (let col = 0; col < width; col++) {
        const lon = ((tile.x * 256 + col * step) / world) * 360 - 180;
        const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (tile.y * 256 + row * step)) / world))) * 180) / Math.PI;
        const exact = timeAt(area, lat, lon);
        const i = row * width + col;
        if (!exact || Math.abs(exact.walk - 900) < 1 || margin[i]! < 0) continue;
        expect(Math.abs(times[i]! - exact.seconds), `${col} ${row}`).toBeLessThan(2);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(500);
  });

  it("compares names as the server does", () => {
    for (const name of ["Kolín,U Nemocnice", "Mělník-Mlazice", "  Náměstí  Míru ", "I. P. Pavlova"]) expect(nameKey(name)).toBe(normalize(name));
    const [a, b] = [{ ...A, name: "Kolín,U Nemocnice" }, { ...B, name: "Kolín,u nemocnice" }];
    const area = prepare({ stops: [a, b], walk });
    expect(meetingPlaces(area, area, 5)).toHaveLength(1);
  });

  it("two can meet where the later one is soonest", () => {
    const at: Record<string, number> = { home: 50, work: 50.1, half: 50.2, near: 50.3, far: 50.4 }; // too far apart to walk
    const from = (times: Record<string, number>) => prepare({ stops: Object.entries(times).map(([id, t]) => stop(id, at[id]!, 14, t)), walk });
    const places = meetingPlaces(from({ home: 0, half: 600, near: 300, far: 900 }), from({ work: 0, half: 600, near: 700, far: 600 }), 5);
    expect(places.map((p) => [p.name, p.times])).toEqual([["half", [600, 600]], ["near", [300, 700]], ["far", [900, 600]]]);
  });

  it("of a place's platforms the soonest counts, once", () => {
    const platforms = [{ ...stop("1", 50, 14, 600), name: "X" }, { ...stop("2", 50, 14, 300), name: "X" }];
    const area = prepare({ stops: platforms, walk });
    expect(meetingPlaces(area, area, 5).map((p) => p.times)).toEqual([[300, 300]]);
  });

  it("every time up to the longest has a band", () => {
    expect(bandOf(0)).toBe(0);
    expect(bandOf(15 * 60)).toBe(0);
    expect(bandOf(15 * 60 + 1)).toBe(1);
    expect(bandOf(90 * 60)).toBe(BANDS.length - 1);
  });
});

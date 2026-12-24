/** Requests for many dates at once: only a few dates in use, the rest waiting, too many refused. */
import type { AddressInfo } from "node:net";
import { get } from "node:http";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Admission, BusyError } from "../src/admission.js";
import { createAppServer } from "../src/server.js";
import { type Loaded, Planner } from "../src/service.js";

const MINI = join(import.meta.dirname, "fixtures", "mini");
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Requests that go on until told to end; `begun` names those that were let in. */
function requests(admission: Admission) {
  const begun: string[] = [];
  const ends = new Map<string, () => void>();
  const start = (name: string, dates: string[], signal?: AbortSignal) =>
    admission.using(dates, signal, () => {
      begun.push(name);
      return new Promise<string>((resolve) => ends.set(name, () => resolve(name)));
    });
  return { begun, start, end: async (name: string) => (ends.get(name)!(), await settle()) };
}

describe("Admission", () => {
  it("lets in requests for dates in use, and others in order as dates are released", async () => {
    const { begun, start, end } = requests(new Admission(2, 10));
    const all = [start("a1", ["a"]), start("b1", ["b"]), start("c1", ["c"]), start("a2", ["a"]), start("d1", ["d"])];
    await settle();
    expect(begun).toEqual(["a1", "b1", "a2"]);
    await end("a1");
    expect(begun).toHaveLength(3); // a2 still uses it
    await end("a2");
    expect(begun.at(-1)).toBe("c1");
    await end("b1");
    expect(begun.at(-1)).toBe("d1");
    for (const name of ["c1", "d1"]) await end(name);
    expect(await Promise.all(all)).toHaveLength(5);
  });

  it("gives a request all its dates at once, or none, even more than the limit when alone", async () => {
    const { begun, start, end } = requests(new Admission(2, 10));
    const all = [start("a", ["a"]), start("bcd", ["b", "c", "d"]), start("e", ["e"])];
    await settle();
    expect(begun).toEqual(["a"]); // e doesn't pass it, or it might wait for ever
    await end("a");
    expect(begun).toEqual(["a", "bcd"]);
    await end("bcd");
    await end("e");
    await Promise.all(all);
  });

  it("forgets one that gives up, and refuses beyond the queue", async () => {
    const { begun, start, end } = requests(new Admission(1, 2));
    const gone = new AbortController();
    const a = start("a", ["a"]);
    const b = start("b", ["b"], gone.signal);
    const c = start("c", ["c"]);
    await expect(start("d", ["d"])).rejects.toBeInstanceOf(BusyError);
    void start("a2", ["a"]); // in use: no need to wait
    gone.abort();
    await expect(b).rejects.toThrow();
    await settle();
    expect(begun).toEqual(["a", "a2"]);
    await end("a");
    await end("a2");
    expect(begun).toEqual(["a", "a2", "c"]);
    await end("c");
    await Promise.all([a, c]);
  });

  it("goes on after one that fails", async () => {
    const admission = new Admission(1, 2);
    const bad = admission.using(["a"], undefined, () => Promise.reject(new Error("no")));
    const good = admission.using(["b"], undefined, async () => "yes");
    await expect(bad).rejects.toThrow("no");
    expect(await good).toBe("yes");
  });
});

const day = (i: number) => `2026-11-${String(2 + i).padStart(2, "0")}`;
const now = () => new Date(2026, 10, 10, 7, 58);

describe("a planner asked about many dates at once", () => {
  it("builds each date once and keeps few in memory", async () => {
    const planner = new Planner(MINI, now, 3);
    const spy = vi.spyOn(planner as unknown as { build(...args: unknown[]): Promise<Loaded> }, "build");
    const cache = (planner as unknown as { cache: Map<string, unknown> }).cache;
    let most = 0;
    const timer = setInterval(() => (most = Math.max(most, cache.size)), 0);
    const ask = (i: number) => planner.plan({ from: "alpha", to: "charlie", date: day(i % 14), time: "08:00", stepFree: true }).finally(() => (most = Math.max(most, cache.size)));
    const answers = await Promise.all(Array.from({ length: 42 }, (_, i) => ask(i)));
    clearInterval(timer);
    expect(answers.map((a) => a.date)).toEqual(Array.from({ length: 42 }, (_, i) => day(i % 14)));
    expect(spy).toHaveBeenCalledTimes(14);
    expect(most).toBeLessThanOrEqual(4);
    expect(cache.size).toBeLessThanOrEqual(3);
  });

  it("says 503 and when to come back when too many wait, and drops those of closed connections", async () => {
    const planner = new Planner(MINI, now, 3);
    const build = vi.spyOn(planner as unknown as { build(...args: unknown[]): Promise<Loaded> }, "build");
    await planner.feed();
    const { admission } = planner as unknown as { admission: { users: Map<string, number>; waiting: unknown[] } };
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    (planner as unknown as { building: Promise<unknown> }).building = gate; // nothing is built until then
    const logs: string[] = [];
    const server = createAppServer(planner, (l) => logs.push(l));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const path = (i: number) => `/api/plan?from=alpha&to=charlie&time=08:00&date=${day(i)}`;
    const first = [0, 1, 2, 3].map((i) => fetch(`http://127.0.0.1:${port}${path(i)}`));
    await vi.waitFor(() => expect(admission.users.size).toBe(4));
    const closed = Array.from({ length: 100 }, (_, i) => get({ port, agent: false, path: path(4 + (i % 10)) }).on("error", () => {}));
    await vi.waitFor(() => expect(admission.waiting).toHaveLength(100));
    const response = await fetch(`http://127.0.0.1:${port}${path(20)}`);
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("5");
    expect(await response.json()).toEqual({ error: expect.stringContaining("try again") });
    for (const request of closed) request.destroy();
    await vi.waitFor(() => expect(admission.waiting).toHaveLength(0));
    open();
    await Promise.all(first);
    expect((await fetch(`http://127.0.0.1:${port}${path(20)}`)).status).toBe(200);
    expect(build).toHaveBeenCalledTimes(5); // not the ten dates given up on
    expect(logs).toEqual([]);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});

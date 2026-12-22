import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";

const MINI = join(import.meta.dirname, "fixtures", "mini");

/** Runs the CLI without a cache (which would be written into the fixture folder) unless asked. */
async function run(...args: string[]) {
  if (!args.some((a) => a.startsWith("--cache") || a === "--no-cache")) args.push("--no-cache");
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => new Date(2026, 10, 10, 7, 58), // Tuesday 10 Nov 2026, 07:58 local time
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("cli", () => {
  it("plans a journey and prints every leg", async () => {
    const { code, out, err } = await run("plan", "--gtfs", MINI, "--from", "alpha", "--to", "delta", "--time", "08:00");
    expect(code).toBe(0);
    expect(out).toBe(
      [
        "Alpha -> Delta, Náměstí, 2026-11-10",
        "",
        "08:05 -> 08:30  (25 min, direct)",
        "  08:05–08:30  bus 300 towards Delta, Náměstí: Alpha -> Delta, Náměstí (2 stops)",
        "",
        "08:00 -> 08:15  (15 min, 1 transfer)",
        "  08:00–08:05  tram 1 towards Charlie: Alpha -> Bravo (1) (1 stop)",
        "  08:05–08:06  walk 1 min: Bravo (1) -> Bravo (2)",
        "  08:08–08:15  bus 200 towards Delta, Náměstí: Bravo (2) -> Delta, Náměstí (1 stop)",
      ].join("\n"),
    );
    expect(err).toMatch(/^Loaded 15 trips on 2026-11-10 \(\d+ patterns, 26 stops\) in \d+ ms; search \d+ ms$/);
  });

  it("defaults to now", async () => {
    const { code, out } = await run("plan", "--gtfs", MINI, "--from", "Alpha", "--to", "Delta", "--max-transfers", "0");
    expect(code).toBe(0);
    // 07:58 on Tuesday: without transfers, the 08:05 express beats the slow 08:00 bus.
    expect(out).toContain("08:05 -> 08:30  (25 min, direct)");
  });

  it("says when there is no journey", async () => {
    const { code, out } = await run("plan", "--gtfs", MINI, "--from", "Alpha", "--to", "Delta", "--date", "2026-11-14");
    expect(code).toBe(1);
    expect(out).toBe("No journey from Alpha to Delta, Náměstí with at most 4 transfers.");
  });

  it.each([
    [["plan", "--gtfs", MINI, "--from", "bra", "--to", "Delta"], '--from "bra" matches several stops: Bravo, Bravo Gate'],
    [["plan", "--gtfs", MINI, "--from", "zulu", "--to", "Delta"], '--from: no stop called "zulu"'],
    [["plan", "--gtfs", MINI, "--from", "Alpha"], "--from and --to are required"],
    [["plan", "--from", "Alpha", "--to", "Delta"], "--gtfs is required"],
    [["plan", "--gtfs", MINI, "--from", "A", "--to", "D", "--time", "noon"], 'not a time: "noon"'],
    [["plan", "--gtfs", MINI, "--from", "Alpha", "--to", "Delta", "--max-transfers=-1"], "--max-transfers must be"],
    [["plan", "--gtfs", MINI, "--from", "Alpha", "--to", "Delta", "--max-transfers", "two"], "--max-transfers must be"],
    [["plan", "--gtfs", join(MINI, "nope"), "--from", "A", "--to", "D"], "missing stops.txt"],
    [["plan", "--gtfs", MINI, "--from", "Alpha", "--to", "Delta", "--arrive-by", ""], 'not a time: ""'],
    [["fly"], 'unknown command "fly"'],
    [["plan", "--colour"], "Unknown option"],
  ])("rejects %j", async (args, message) => {
    const { code, err } = await run(...args);
    expect(code).toBe(2);
    expect(err).toContain(message);
  });

  it("--arrive-by plans backwards from when to be there", async () => {
    const { code, out } = await run("plan", "--gtfs", MINI, "--from", "Alpha", "--to", "Delta", "--arrive-by", "08:30");
    expect(code).toBe(0);
    const lines = out.split("\n");
    expect(lines[0]).toBe("Alpha -> Delta, Náměstí, 2026-11-10, arriving by 08:30");
    expect(lines.filter((l) => /^\d\d:\d\d -> /.test(l))).toEqual(["08:05 -> 08:30  (25 min, direct)", "08:10 -> 08:25  (15 min, 1 transfer)"]);
    const { out: all } = await run("plan", "--gtfs", MINI, "--from", "Alpha", "--to", "Delta", "--arrive-by", "08:30", "--list");
    expect(all).toContain("08:00 -> 08:15");
  });

  it("--arrive-by says when nothing gets there in time", async () => {
    const { code, out } = await run("plan", "--gtfs", MINI, "--from", "Charlie", "--to", "Echo", "--arrive-by", "08:39");
    expect(code).toBe(1);
    expect(out).toBe("No journey from Charlie to Echo arriving by 08:39 with at most 4 transfers.");
  });

  it("--arrive-by shortly after midnight looks at the evening before", async () => {
    const { code, out } = await run("plan", "--gtfs", MINI, "--from", "Alpha", "--to", "Delta", "--date", "2026-11-11", "--arrive-by", "00:20");
    expect(code).toBe(0);
    expect(out).toMatch(/^Alpha -> Delta, Náměstí, 2026-11-10, arriving by 00:20 \(\+1\)\n/);
    expect(out).toContain("08:10 -> 08:25");
  });

  it("--arrive-by and --time don't go together", async () => {
    const { code, err } = await run("plan", "--gtfs", MINI, "--from", "Alpha", "--to", "Delta", "--arrive-by", "08:30", "--time", "08:00");
    expect(code).toBe(2);
    expect(err).toContain("--time and --arrive-by don't go together");
  });

  it("lists stops", async () => {
    const { code, out } = await run("stops", "--gtfs", MINI, "--search", "foxtrot");
    expect(code).toBe(0);
    expect(out).toBe("Foxtrot North\nFoxtrot South");
  });
});

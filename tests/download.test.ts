/**
 * `serve --download`: fetching a feed's zip, and putting it in place of the one before.
 * Against a real HTTP server on this machine, with real zip files.
 */
import { spawnSync } from "node:child_process";
import fs, { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { downloadFeed } from "../src/download.js";
import * as serverModule from "../src/server.js";
import { Planner } from "../src/service.js";

vi.mock("../src/server.js", { spy: true });
const realCreate = (await vi.importActual<typeof serverModule>("../src/server.js")).createAppServer;

const MINI = join(import.meta.dirname, "fixtures", "mini");
let root: string;
let dir: string;
let server: Server;
let url: string;
let zip: Buffer;
let answer: { status?: number; etag?: string | undefined; cut?: boolean };
let asked: (string | undefined)[];

/** A zip of files kept as they are (method 0), so that no tool is needed to write one. */
function zipOf(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const body = Buffer.from(text);
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(0x5c21, 8); // 2026-01-01
    fields.writeUInt32LE(crc32(body), 10);
    fields.writeUInt32LE(body.length, 14);
    fields.writeUInt32LE(body.length, 18);
    fields.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04"), fields, Buffer.from(name), body]);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(at, 10);
    directory.push(Buffer.concat([Buffer.from("PK\x01\x02"), Buffer.from([20, 0]), fields, rest, Buffer.from(name)]));
    parts.push(local);
    at += local.length;
  }
  const listed = Buffer.concat(directory);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(directory.length, 4);
  end.writeUInt16LE(directory.length, 6);
  end.writeUInt32LE(listed.length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, listed, Buffer.from("PK\x05\x06"), end]);
}

function miniFeed(change: (name: string, text: string) => string = (_, text) => text): Record<string, string> {
  return Object.fromEntries(readdirSync(MINI).map((name) => [name, change(name, readFileSync(join(MINI, name), "utf8"))]));
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "transit-raptor-download-"));
  dir = join(root, "feed");
  zip = zipOf(miniFeed());
  answer = { etag: '"one"' };
  asked = [];
  server = createServer((req, res) => {
    asked.push(req.headers["if-none-match"]);
    if (answer.etag) res.setHeader("ETag", answer.etag);
    if (answer.status) return void res.writeHead(answer.status).end("no");
    if (answer.etag && req.headers["if-none-match"] === answer.etag) return void res.writeHead(304).end();
    res.writeHead(200, { "Content-Length": zip.length });
    if (!answer.cut) return void res.end(zip);
    res.write(zip.subarray(0, zip.length >> 1), () => res.destroy());
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/gtfs.zip?key=secret`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  rmSync(root, { recursive: true, force: true });
});

const leaves = async (planner: Planner) =>
  (await planner.plan({ from: "Alpha", to: "Delta", date: "2026-11-10", time: "08:00", window: 0 })).journeys.map((j) => j.departure);

describe("downloadFeed", () => {
  it("puts a feed one can plan with into a folder that wasn't there", async () => {
    expect(await downloadFeed(url, dir)).toBe("new");
    expect(await leaves(new Planner(dir))).toEqual(["08:05", "08:00"]);
    expect(readdirSync(root)).toEqual(["feed"]); // no zip, no half of anything
  });

  it("fetches nothing while the publisher's file is the same", async () => {
    await downloadFeed(url, dir);
    zip = Buffer.from("not asked for");
    expect(await downloadFeed(url, dir)).toBe("unchanged");
    expect(asked).toEqual([undefined, '"one"']);
  });

  it("fetches all of it again from another address, or when a file has gone", async () => {
    await downloadFeed(url, dir);
    await downloadFeed(`${url}2`, dir);
    rmSync(join(dir, "stop_times.txt"));
    expect(await downloadFeed(`${url}2`, dir)).toBe("new");
    expect(asked).toEqual([undefined, undefined, undefined]);
  });

  it("waits until the files it has read are closed: Windows renames no folder with an open one in it", async () => {
    const close = fs.close;
    const slow = vi.spyOn(fs, "close").mockImplementation((fd, done) => void setTimeout(() => close(fd, done), 50));
    try {
      expect(await downloadFeed(url, dir)).toBe("new");
      expect(await downloadFeed(`${url}2`, dir)).toBe("new");
      expect(slow).toHaveBeenCalled();
    } finally {
      slow.mockRestore();
    }
  });

  it("is noticed by a running planner, which then plans with the new feed", async () => {
    await downloadFeed(url, dir);
    const planner = new Planner(dir, () => new Date(2026, 10, 10, 8));
    expect(await leaves(planner)).toEqual(["08:05", "08:00"]);
    zip = zipOf(miniFeed((_, text) => text.replace("L3express,08:05:00,08:05:00", "L3express,08:07:30,08:07:30")));
    answer.etag = '"two"';
    expect(await downloadFeed(url, dir)).toBe("new");
    expect(await planner.checkForNewFeed()).toBe("waiting");
    expect(await planner.checkForNewFeed()).toBe("reloaded");
    expect(await leaves(planner)).toEqual(["08:07", "08:00"]);
  });

  it("sees the same file from a publisher that names no version", async () => {
    answer.etag = undefined;
    expect(await downloadFeed(url, dir)).toBe("new");
    expect(await downloadFeed(url, dir)).toBe("unchanged");
    expect(asked).toEqual([undefined, undefined]);
  });

  it("brings back the feed before when it was stopped between moving that away and the new one in", async () => {
    await downloadFeed(url, dir);
    mkdirSync(join(root, ".feed.transit-raptor-download"));
    renameSync(dir, join(root, ".feed.transit-raptor-download", "old"));
    answer.status = 503;
    await expect(downloadFeed(url, dir)).rejects.toThrow(/HTTP 503/);
    expect(await leaves(new Planner(dir))).toEqual(["08:05", "08:00"]);
  });

  it("keeps the binary cache's folder, for the next start to overwrite", async () => {
    await downloadFeed(url, dir);
    mkdirSync(join(dir, ".transit-raptor-cache"));
    answer.etag = '"two"';
    await downloadFeed(url, dir);
    expect(existsSync(join(dir, ".transit-raptor-cache"))).toBe(true);
  });

  const failures: [string, () => void, RegExp][] = [
    ["an HTTP error", () => void (answer.status = 503), /HTTP 503/],
    ["a connection cut off half way", () => void (answer.cut = true), /./],
    ["a page instead of a zip", () => void (zip = Buffer.from("<html>Moved</html>")), /can't be unpacked/],
    ["a zip that is no feed", () => void (zip = zipOf({ "readme.txt": "hello" })), /no stops\.txt/],
    ["a feed without a calendar", () => void (zip = zipOf(Object.fromEntries(Object.entries(miniFeed()).filter(([name]) => !name.startsWith("calendar"))))), /calendar\.txt/],
    ["a feed with a column renamed", () => void (zip = zipOf(miniFeed((name, text) => (name === "stops.txt" ? text.replace("stop_id,", "id,") : text)))), /./],
    ["a feed in a folder inside the zip", () => void (zip = zipOf({ "gtfs/stops.txt": "stop_id" })), /no stops\.txt/],
  ];
  it.each(failures)("leaves the feed before as it was after %s", async (_, fail, message) => {
    await downloadFeed(url, dir);
    answer.etag = '"two"';
    fail();
    const error = await downloadFeed(url, dir).then(() => undefined, (e: Error) => e);
    expect(error?.message).toMatch(message);
    expect(error?.message).not.toContain("secret");
    expect(readdirSync(root)).toEqual(["feed"]);
    expect(await leaves(new Planner(dir))).toEqual(["08:05", "08:00"]);
    // The next try isn't told "unchanged" for a file that was never put in place.
    asked = [];
    await downloadFeed(url, dir).catch(() => {});
    expect(asked).toEqual(['"one"']);
  });

  it("doesn't replace a folder that holds anything but a feed", async () => {
    mkdirSync(dir);
    writeFileSync(join(dir, "thesis.docx"), "years of work");
    await expect(downloadFeed(url, dir)).rejects.toThrow(/thesis\.docx/);
    expect(readFileSync(join(dir, "thesis.docx"), "utf8")).toBe("years of work");
    expect(asked).toEqual([]);
  });

  it("goes on updating a feed whose zip has other files in it", async () => {
    zip = zipOf({ ...miniFeed(), "LICENSE": "CC BY", "docs/readme.md": "hello" });
    await downloadFeed(url, dir);
    answer.etag = '"two"';
    zip = zipOf(miniFeed());
    expect(await downloadFeed(url, dir)).toBe("new");
  });

  it("isn't put off by what Finder and Explorer leave in a folder", async () => {
    await downloadFeed(url, dir);
    for (const name of [".DS_Store", "desktop.ini"]) writeFileSync(join(dir, name), "");
    answer.etag = '"two"';
    zip = zipOf(miniFeed((_, text) => `${text}\n`));
    expect(await downloadFeed(url, dir)).toBe("new");
  });

  it("replaces a feed that was unpacked by hand", async () => {
    cpSync(MINI, dir, { recursive: true });
    expect(await downloadFeed(url, dir)).toBe("new");
  });
});

describe("serve --download", () => {
  const run = async (...args: string[]) => {
    const err: string[] = [];
    const code = await main(["serve", "--gtfs", dir, "--no-cache", ...args], { out: () => {}, err: (l) => err.push(l), now: () => new Date() });
    return { code, first: err[0] };
  };

  it("needs a web address, and --reload to take the new feed up", async () => {
    expect(await run("--download", "gtfs.zip")).toEqual({ code: 2, first: expect.stringContaining("--download must be") });
    expect(await run("--download", "file:///etc/passwd")).toEqual({ code: 2, first: expect.stringContaining("--download must be") });
    const secret = await run("--download", "https://me:secret@example.org/gtfs.zip");
    expect(secret).toEqual({ code: 2, first: expect.stringContaining("--download must be") });
    expect(secret.first).not.toContain("secret");
    expect(await run("--download", url, "--reload", "0")).toEqual({ code: 2, first: expect.stringContaining("--reload") });
    expect(asked).toEqual([]);
  });

  it("stops with the reason when there is no feed at all", async () => {
    answer.status = 404;
    const { code, first } = await run("--download", url);
    expect(code).toBe(2);
    expect(first).toMatch(/HTTP 404/);
  });
});

it("a server goes on after a check for a new feed went wrong", async () => {
  await downloadFeed(url, dir);
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const said: string[] = [];
  const before = ["SIGTERM", "SIGINT"].map((signal) => process.listeners(signal as "SIGTERM"));
  const io = { out: () => {}, err: (l: string) => void said.push(l), now: () => new Date() };
  let app: Server | undefined;
  const create = vi.spyOn(serverModule, "createAppServer").mockImplementation((...args) => (app = realCreate(...args)));
  try {
    expect(await main(["serve", "--gtfs", dir, "--no-cache", "--port", "18097", "--download", url], io)).toBe(0);
    rmSync(dir, { recursive: true });
    answer.status = 503;
    for (const hour of [1, 2]) {
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      await vi.waitFor(() => expect(said.filter((l) => l.includes("HTTP 503"))).toHaveLength(hour), { interval: 20 });
    }
  } finally {
    create.mockRestore();
    vi.useRealTimers();
    app?.close();
    ["SIGTERM", "SIGINT"].forEach((signal, i) => {
      for (const l of process.listeners(signal as "SIGTERM")) if (!before[i]!.includes(l)) process.removeListener(signal, l);
    });
  }
});

it("the test's own zip is one that unzip accepts", () => {
  const path = join(root, "check.zip");
  writeFileSync(path, zip);
  const { status, error } = spawnSync("unzip", ["-tqq", path]);
  if (!error) expect(status).toBe(0); // no unzip on this machine: nothing to check with
});

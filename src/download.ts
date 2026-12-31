/**
 * Fetching a feed's zip from its publisher, for `serve --download` and `npm run fetch-pid`.
 *
 * The new feed is unpacked beside the one in use and renamed into its place once it looks like a
 * feed, so whatever goes wrong before that leaves the old one as it was. A running server notices
 * the change by itself (Planner.checkForNewFeed).
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { CACHE_DIR, openFeed } from "./cache.js";
import { FEED_FILES, FeedError, REQUIRED } from "./gtfs.js";

/** What the publisher said about the file in place, to ask next time only for a newer one. */
const RECORD = ".transit-raptor-download.json";

/** Where a download is unpacked: beside the feed, since a rename can't cross to another disk. */
const WORK_SUFFIX = ".transit-raptor-download";

/** PID's 50 MB take seconds; this is for a connection that has gone silent. */
const TIMEOUT_MS = 10 * 60_000;

interface Record {
  /** Not the address itself: some have a key in them. */
  readonly source: string;
  /** SHA-256 of the zip. */
  readonly content: string;
  readonly etag: string | null;
  readonly lastModified: string | null;
}

/** Puts the feed at `url` into `gtfsDir`, unless the one there is still the publisher's latest. */
export async function downloadFeed(url: string, gtfsDir: string): Promise<"new" | "unchanged"> {
  const target = resolve(gtfsDir);
  const work = join(dirname(target), `.${basename(target)}${WORK_SUFFIX}`);
  const old = join(work, "old");
  // Stopped between the two renames below: the feed before is still there.
  if (!existsSync(target) && hasFeed(old)) renameSync(old, target);
  checkReplaceable(target);
  const source = createHash("sha256").update(url).digest("hex");
  const headers: { [name: string]: string } = { "User-Agent": "transit-raptor (https://github.com/Gallileee/transit-raptor)" };
  const before = hasFeed(target) ? readRecord(target) : undefined;
  if (before?.source === source) {
    if (before.etag) headers["If-None-Match"] = before.etag;
    else if (before.lastModified) headers["If-Modified-Since"] = before.lastModified;
  }

  const zip = join(work, "feed.zip");
  const fresh = join(work, "new");
  try {
    rmSync(work, { recursive: true, force: true });
    mkdirSync(fresh, { recursive: true });
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.status === 304) return "unchanged";
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new FeedError(`the publisher answered HTTP ${response.status}`);
    }
    await pipeline(Readable.fromWeb(response.body as ReadableStream), createWriteStream(zip));

    const content = await hashOf(zip);
    // A publisher without ETag or Last-Modified sends the same file every time.
    if (before?.source === source && before.content === content) return "unchanged";
    await unpack(work);
    const missing = REQUIRED.find((name) => !existsSync(join(fresh, name)));
    if (missing) throw new FeedError(`what was downloaded is no GTFS feed: it has no ${missing}`);
    for (const name of readdirSync(fresh)) if (!isFeeds(name)) rmSync(join(fresh, name), { recursive: true, force: true });
    // Read as a server would: one that can't be read must not take the place of one that can.
    // (With no feed before, one that fails on some dates is still better than none.)
    const { compiled } = await openFeed(fresh, { shapes: false });
    const error = compiled.trips.find((trip) => trip.error)?.error;
    if (error && hasFeed(target)) throw new FeedError(`the new feed is damaged: ${error}`);
    // Files in a zip can carry any date, the same one every day too; a server goes by date and size.
    const now = new Date();
    for (const name of FEED_FILES) if (existsSync(join(fresh, name))) utimesSync(join(fresh, name), now, now);
    const record: Record = { source, content, etag: response.headers.get("etag"), lastModified: response.headers.get("last-modified") };
    writeFileSync(join(fresh, RECORD), JSON.stringify(record));

    // The cache no longer matches, but its file is then overwritten and not left behind.
    if (existsSync(join(target, CACHE_DIR))) renameSync(join(target, CACHE_DIR), join(fresh, CACHE_DIR));
    if (existsSync(target)) renameSync(target, old);
    try {
      renameSync(fresh, target);
    } catch (e) {
      if (existsSync(old)) renameSync(old, target);
      throw e;
    }
    return "new";
  } catch (e) {
    if (e instanceof FeedError) throw e;
    const { code, message } = ((e as Error).cause ?? e) as NodeJS.ErrnoException;
    throw new FeedError(`the feed can't be downloaded: ${code ?? message}`);
  } finally {
    // Unless the feed before is still in it and couldn't be put back: the next download does that.
    if (existsSync(target) || !existsSync(old)) rmSync(work, { recursive: true, force: true });
  }
}

export function hasFeed(gtfsDir: string): boolean {
  return REQUIRED.every((name) => existsSync(join(gtfsDir, name)));
}

/** A name for a file of a feed (GTFS-Flex has a .geojson). */
function isFeeds(name: string): boolean {
  return /\.(txt|geojson)$/i.test(name);
}

/** `--gtfs .` by mistake must not cost anyone their files. */
function checkReplaceable(target: string): void {
  if (!existsSync(target)) return;
  const names = readdirSync(target);
  const other = names.find((name) => !isFeeds(name) && ![CACHE_DIR, RECORD, ".DS_Store", "desktop.ini"].includes(name));
  if (other !== undefined || (names.length > 0 && !hasFeed(target) && !names.includes(RECORD))) {
    throw new FeedError(`${target} holds more than a feed (${other ?? names[0]}), so a download won't replace it; name another folder`);
  }
}

function readRecord(target: string): Record | undefined {
  try {
    return JSON.parse(readFileSync(join(target, RECORD), "utf8")) as Record;
  } catch {
    return undefined; // unpacked by hand, or damaged: fetched again
  }
}

async function hashOf(path: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

/**
 * Unpacks feed.zip in `work` into `new` there.
 * Node can't read zip files, so the system does: `unzip` (Linux, macOS, Git Bash) or `tar` (bsdtar,
 * part of Windows 10+ and macOS). GNU tar can't, so it comes second.
 * No full paths: GNU tar takes "C:" for another computer and looks for it.
 */
async function unpack(work: string): Promise<void> {
  const errors: string[] = [];
  for (const [command, args] of [
    ["unzip", ["-q", "-o", "feed.zip", "-d", "new"]],
    ["tar", ["-xf", "feed.zip", "-C", "new"]],
  ] as const) {
    const error = await run(command, args, work);
    if (error === undefined) return;
    errors.push(`${command}: ${error}`);
  }
  throw new FeedError(`what was downloaded can't be unpacked (${errors.join("; ")})`);
}

/** Why the command failed, or undefined when it didn't. */
function run(command: string, args: readonly string[], cwd: string): Promise<string | undefined> {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "ignore", "pipe"] });
    let said = "";
    child.stderr.setEncoding("utf8").on("data", (text: string) => (said = (said + text).slice(0, 300)));
    child.once("error", (e) => done(e.message));
    child.once("close", (code) => done(code === 0 ? undefined : said.trim() || `exit code ${code}`));
  });
}

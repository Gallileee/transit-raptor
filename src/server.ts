/**
 * A small HTTP server: a JSON API over the planner, and the web page in web/.
 *
 *   GET /api/stops?q=andel[&date=YYYY-MM-DD]          -> ["Anděl"]
 *   GET /api/plan?from=&to=[&date=][&time=HH:MM][&arriveBy=1][&window=MIN][&maxTransfers=N][&list=1][&stepFree=1][&earlier=N][&later=N]
 *   GET /api/departures?stop=[&date=][&time=HH:MM][&limit=N][&window=MIN]
 *   GET /api/reach?from=|to=[&date=][&time=HH:MM][&window=MIN][&within=MIN][&maxTransfers=N][&stepFree=1]
 *   GET /api/feed  -> {"firstDate":"2026-11-09","lastDate":"2026-11-22","loadedAt":"2026-11-14T16:24:05.120Z"}
 *   GET /, /app.js, /clock.js, /trips.js, /style.css, /departures, /departures.js,
 *       /reach, /reach.js, /reach-field.js -> the pages
 *   GET /icon-192.png, /icon-512.png, /icon-maskable-512.png -> the manifest's icons, for installing
 *   GET /favicon.svg, /manifest.webmanifest -> the icon and the web app manifest; /favicon.ico -> 204
 *
 * What a browser can unpack is sent compressed: a list of a whole day is 4.9 MB of JSON, and 63 kB as
 * Brotli. The pages' files carry an ETag, so opening a page again sends none of them.
 *
 * Only node:http, no framework: three routes don't need one. It listens on 127.0.0.1 unless told
 * otherwise, serves a fixed list of files (no paths from the URL reach the file system) and
 * answers bad input with 400 and a message, never with a stack trace.
 */
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import { BusyError } from "./admission.js";
import { FeedError } from "./gtfs.js";
import { type Planner, RequestError } from "./service.js";
import { TimeError } from "./time.js";

const WEB_DIR = join(import.meta.dirname, "..", "web");

const STATIC: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/clock.js": { file: "clock.js", type: "text/javascript; charset=utf-8" },
  "/trips.js": { file: "trips.js", type: "text/javascript; charset=utf-8" },
  "/style.css": { file: "style.css", type: "text/css; charset=utf-8" },
  "/departures": { file: "departures.html", type: "text/html; charset=utf-8" },
  "/departures.js": { file: "departures.js", type: "text/javascript; charset=utf-8" },
  "/reach": { file: "reach.html", type: "text/html; charset=utf-8" },
  "/reach.js": { file: "reach.js", type: "text/javascript; charset=utf-8" },
  "/reach-field.js": { file: "reach-field.js", type: "text/javascript; charset=utf-8" },
  "/favicon.svg": { file: "favicon.svg", type: "image/svg+xml" },
  "/icon-192.png": { file: "icon-192.png", type: "image/png" },
  "/icon-512.png": { file: "icon-512.png", type: "image/png" },
  "/icon-maskable-512.png": { file: "icon-maskable-512.png", type: "image/png" },
  "/manifest.webmanifest": { file: "manifest.webmanifest", type: "application/manifest+json; charset=utf-8" },
};

// The page loads Leaflet from cdnjs and map tiles from OpenStreetMap; nothing else.
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://cdnjs.cloudflare.com",
  "style-src 'self' https://cdnjs.cloudflare.com",
  "img-src 'self' data: https://tile.openstreetmap.org",
  "manifest-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
].join("; ");

export function createAppServer(planner: Planner, log: (line: string) => void = () => {}): Server {
  return createServer((req, res) => {
    // A closed connection: nobody waits for the answer any more.
    const gone = new AbortController();
    res.once("close", () => gone.abort());
    handle(planner, req, res, gone.signal).catch((e: unknown) => {
      if (gone.signal.aborted) return;
      log(`error: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      if (!res.headersSent) void json(req, res, 500, { error: "internal error" });
      else res.end();
    });
  });
}

async function handle(planner: Planner, req: IncomingMessage, res: ServerResponse, signal: AbortSignal): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return json(req, res, 405, { error: "method not allowed" });
  }

  const page = STATIC[url.pathname];
  if (page) {
    const file = await webFile(page.file);
    res.setHeader("Content-Security-Policy", CSP);
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("ETag", file.etag);
    if (req.headers["if-none-match"]?.split(/,\s*/).includes(file.etag)) {
      res.setHeader("Vary", "Accept-Encoding");
      res.writeHead(304).end();
      return;
    }
    // Compressed once and kept, so as small as it gets. PNG files are compressed already.
    return send(req, res, 200, page.type, file.body, page.type === "image/png" ? undefined : (coding) => (file.packed[coding] ??= pack(coding, file.body, 11)));
  }
  // The pages link /favicon.svg; browsers and tools that still ask for /favicon.ico get an empty
  // answer instead of a 404 in their console.
  if (url.pathname === "/favicon.ico") {
    res.writeHead(204, { "Cache-Control": "no-cache" });
    res.end();
    return;
  }

  try {
    if (url.pathname === "/api/stops") {
      const q = url.searchParams.get("q") ?? "";
      return await json(req, res, 200, q.trim() ? await planner.stops(q, url.searchParams.get("date") ?? undefined) : []);
    }
    if (url.pathname === "/api/departures") {
      const p = url.searchParams;
      return await json(
        req,
        res,
        200,
        await planner.departures({
          stop: p.get("stop") ?? "",
          date: p.get("date") || undefined,
          time: p.get("time") || undefined,
          limit: number(p.get("limit"), "limit"),
          window: number(p.get("window"), "window"),
        }, signal),
      );
    }
    if (url.pathname === "/api/reach") {
      const p = url.searchParams;
      return await json(
        req,
        res,
        200,
        await planner.reach({
          from: p.get("from") || undefined,
          to: p.get("to") || undefined,
          date: p.get("date") || undefined,
          time: p.get("time") || undefined,
          window: number(p.get("window"), "window"),
          within: number(p.get("within"), "within"),
          maxTransfers: number(p.get("maxTransfers"), "maxTransfers"),
          stepFree: flag(p.get("stepFree")),
        }, signal),
      );
    }
    if (url.pathname === "/api/feed") {
      return await json(req, res, 200, await planner.feed());
    }
    if (url.pathname === "/api/plan") {
      const p = url.searchParams;
      return await json(
        req,
        res,
        200,
        await planner.plan({
          from: p.get("from") ?? "",
          to: p.get("to") ?? "",
          date: p.get("date") || undefined,
          time: p.get("time") || undefined,
          arriveBy: flag(p.get("arriveBy")),
          window: number(p.get("window"), "window"),
          maxTransfers: number(p.get("maxTransfers"), "maxTransfers"),
          list: flag(p.get("list")),
          stepFree: flag(p.get("stepFree")),
          earlier: number(p.get("earlier"), "earlier"),
          later: number(p.get("later"), "later"),
        }, signal),
      );
    }
  } catch (e) {
    if (e instanceof RequestError) {
      return json(req, res, 400, { error: e.message, suggestions: e.suggestions });
    }
    if (e instanceof TimeError) {
      return json(req, res, 400, { error: e.message, suggestions: [] });
    }
    if (e instanceof BusyError) {
      res.setHeader("Retry-After", String(e.retryAfterSeconds));
      return json(req, res, 503, { error: e.message });
    }
    if (e instanceof FeedError) {
      return json(req, res, 503, { error: `the timetable can't be loaded: ${e.message}` });
    }
    throw e;
  }
  return json(req, res, 404, { error: "not found" });
}

function number(text: string | null, name: string): number | undefined {
  if (text === null || text === "") return undefined;
  const value = Number(text);
  if (!Number.isFinite(value)) throw new RequestError(`${name} must be a number`);
  return value;
}

function flag(text: string | null): boolean {
  return text === "1" || text === "true";
}

function json(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  const text = Buffer.from(JSON.stringify(body));
  // Brotli at 4 takes about as long as gzip and leaves a third of it: journeys repeat each other.
  return send(req, res, status, "application/json; charset=utf-8", text, (coding) => pack(coding, text, 4));
}

type Coding = "br" | "gzip";

/** Off this thread, so a large answer doesn't hold up the others. */
function pack(coding: Coding, body: Buffer, quality: number): Promise<Buffer> {
  if (coding === "gzip") return promisify(gzip)(body);
  return promisify(brotliCompress)(body, {
    params: { [constants.BROTLI_PARAM_QUALITY]: quality, [constants.BROTLI_PARAM_SIZE_HINT]: body.length },
  });
}

/** Less than this fits one packet either way. */
const WORTH_PACKING = 1400;

/** `packed` gives the body compressed; without it, it is sent as it is. */
async function send(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  type: string,
  body: Buffer,
  packed?: (coding: Coding) => Promise<Buffer>,
): Promise<void> {
  res.setHeader("Content-Type", type);
  if (packed && body.length >= WORTH_PACKING) {
    res.setHeader("Vary", "Accept-Encoding");
    const coding = codingFor(req.headers["accept-encoding"]);
    if (coding) {
      body = await packed(coding);
      res.setHeader("Content-Encoding", coding);
    }
  }
  res.writeHead(status, { "Content-Length": body.length });
  res.end(req.method === "HEAD" ? undefined : body);
}

/** The best of ours the browser takes ("gzip, deflate, br;q=0.5"), if any. */
function codingFor(accepted: string | string[] | undefined): Coding | undefined {
  const takes = String(accepted ?? "").toLowerCase().split(",").map((part) => part.split(";").map((s) => s.trim()));
  return (["br", "gzip"] as const).find((coding) => takes.some(([name, q]) => name === coding && !/^q=0(\.0*)?$/.test(q ?? "")));
}

interface WebFile {
  readonly version: string;
  readonly body: Buffer;
  readonly etag: string;
  readonly packed: Partial<Record<Coding, Promise<Buffer>>>;
}

const webFiles = new Map<string, WebFile>();

/** A file of web/, read again only when it has changed. */
async function webFile(name: string): Promise<WebFile> {
  const path = join(WEB_DIR, name);
  const { size, mtimeMs } = await stat(path);
  const version = `${size} ${mtimeMs}`;
  let file = webFiles.get(name);
  if (file?.version !== version) {
    const body = await readFile(path);
    // Weak: the same for the file compressed and not.
    file = { version, body, etag: `W/"${createHash("sha256").update(body).digest("base64url").slice(0, 22)}"`, packed: {} };
    webFiles.set(name, file);
  }
  return file;
}

# One command: a container that fetches its own timetable

Date: 2026-12-31.

## Why

Trying the planner takes Node, a clone, a build and a separate download, and the timetable is out of date two weeks later
(the copy on this laptop ended on 25 Dec). `serve` already takes up a new download by itself; nothing makes one.

Measured first, in `node:24-alpine` with PID's feed of 31 Dec:

- 512 MB: starts, and dies of a full JavaScript heap at the fourth search (three dates, step-free). Node gives itself half of the
  container's memory for its heap.
- The feed takes about 130 MB, each date 75-110 MB more, and taking up a new feed holds two feeds at once.
- `docker stop` ends in a kill (exit 137): a process with number 1 gets no default handling of SIGTERM.

## Decisions

1. **`serve --download URL`**, not a script inside the image: it works for any city's feed and without Docker. It fetches the zip at
   the start and looks for a new one every hour, with `If-None-Match` / `If-Modified-Since`, so an unchanged feed costs one 304.
2. **The new feed is unpacked beside the old one and renamed into place**, after a check that it has the files a feed must have. Any
   failure leaves the old one. `checkForNewFeed` then does what it does today.
3. **The folder is replaced only when all in it is a feed's**: `--gtfs .` must not cost anyone their files.
4. **Unpacking stays with `unzip` / `tar`**, as in `fetch-pid`, which now uses the same code. Alpine's busybox has `unzip`.
5. **The address is never logged with its query**, and kept only as a hash: many agencies put a key there.
6. **SIGTERM and SIGINT close the server** and let answers under way finish.
7. **The memory the image needs is what the measurement says**, written down in the README, and not less.

## Tasks

1. `src/download.ts`: `downloadFeed(url, gtfsDir): Promise<"new" | "unchanged">`. `tests/download.test.ts`.
2. `serve --download`, stopping on a signal. `scripts/fetch-pid.mjs` on top of `downloadFeed`.
3. `Dockerfile`, `.dockerignore`, `scripts/smoke-container.sh`, a CI job that runs it.
4. README, CHANGELOG, PROGRESS.

## Acceptance

- `docker run` with nothing but a port plans in Prague today; a container started again without a network uses the feed in its volume.
- After an HTTP error, a cut-off download, a page instead of a zip, or a zip without a feed, the feed before still answers.
- A stress over 12 dates while a new feed is taken up: no failed request and no kill, at the memory the README names.
- `docker stop` ends with exit code 0 in under 2 s; the process isn't root.

## Not now

- A public site: that needs a limit per visitor and a tile server that allows it (README, Limitations).
- 512 MB: the feed would have to be let go before the next is read, and requests would wait meanwhile.

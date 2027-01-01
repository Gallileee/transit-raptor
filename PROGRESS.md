# Progress log

## 2027-01-01: why tests/download.test.ts failed once

That run's message was not kept, so its cause is not certain. Two things can fail "fetches all of it again from another address":
- A fault, fixed: `readCsv` was done at the end of a file's text, before the file was closed, and Windows renames no folder with an open
  file in it (EPERM). With every close put off by 1 ms or more, 3 of 3 downloads failed, now none. With nothing put off it never
  happened in 13,000 downloads, so it is rare.
- A starved machine, not fixed: with eight whole suites at once the test passed its 5 s limit in 4 of 16 runs, with other tests of other files. It
  starts `unzip` three times. Alone it takes 0.25 s and failed in none of 13 runs.

## 2027-01-01 (scheduled run): a cancelled ride said in view, and when to leave

Why: next step 3 of the entry below.

Done:
- The message about rides cancelled since the search moves to the bottom of the screen while its place is out of view and it is
  about the selected journey. It is one element that changes its position, not a second one, so screen readers hear it once. It can be closed.
- A refresh keeps what is in view in its place (`keepingView` in app.js). Before, a message appearing above moved the list
  by its height, as the browser's own scroll anchoring loses a journey that is replaced.
- "leave by 08:32" on `/reach`, for one deadline (`window=0`). `/api/reach` gives `at`, the instant of the deadline, and the page takes the
  seconds off that and reads it in the feed's zone: a time per stop from the server would leave out the walk to the stop.

Verified: typecheck; 492 unit tests, also with TZ=UTC (there tests/download.test.ts failed once in five runs, in code this does not touch); 137 e2e (Edge). On 25 Oct and 29 Mar 2026 in Prague the time is that of the last
journey `/api/plan` finds by arrival. Screenshots at 375 and 1440 px, light and dark, with the clocks going back.

Not verified: on a real phone, in Safari, or with a screen reader (the test counts the changes of the live region); PID's feed; by an independent tester.

Next steps:
1. A public address and 512 MB: as in the entry below.
2. For an hour of deadlines ("some time in the hour before") there is no one time to leave by: the popup could give it for the last one.

## 2026-12-31 (scheduled run): a container that fetches its own timetable

Why: trying the planner took Node, a build and a separate download, and the timetable ran out after two weeks. `serve` took up a
new download, but nothing made one.

Done (plan: docs/plans/2026-12-31-container.md): download.ts, `serve --download`, a Dockerfile, scripts/smoke-container.sh in CI,
stopping on SIGTERM. The new feed is read before it replaces the old one.

Verified: typecheck; 484 unit tests; 128 e2e (Edge); the smoke test. With PID's feed of 31 Dec and people searching four dates while a new
download is checked and taken up: 1 GB is enough (peak 924 MB, 1,183 searches, none failed, the slowest 7 s; 943 MB with twelve dates), 768 MB is not.

Not verified: on Linux outside Docker Desktop and CI; another city's feed; the hourly check over days; by an independent tester.

Next steps:
1. A public address: needs a limit per visitor, map tiles from a server that allows it, and a host with 1 GB (owner).
2. 512 MB: let go of the old feed before reading the new one, or read it in a process of its own and hand over the cache file.
3. "Leave by 08:32" in the Reach popup; a cancelled ride said on the way too on a phone.

## 2026-12-29 (scheduled run): from where one is there by a time

Why: next step 1 of the entry below.

Done (plan: docs/plans/2026-12-29-reach-by.md): `reachingBy` in arrive-by.ts (reach.ts on the mirrored timetable),
`/api/reach?to=`, "Leave at" / "Arrive by" on `/reach`, with links and two places.

Verified: typecheck; 462 unit tests, random networks against a search written another way among them; build; e2e (Edge).
On PID, 22 Dec, 7,039 pairs of stop and deadline (a quarter of the searches step-free) against ordinary searches: leaving at the
time found one is there, a second later not; none wrong. 1440 and 375 px, light and dark, no overflow, no console errors.

Not verified: by an independent tester; the nights the clocks change.

Next steps:
1. On a phone the line about a cancelled ride can be above what is in view: say it on the way too.
2. "Leave by 08:32" in the popup, with "by just that time": the server has to say it, for the nights the clocks change.
3. Walks along streets, not as the crow flies: needs OpenStreetMap's footpaths, a much larger download.

## 2026-12-29: how far one gets, and where two can meet

Why: what was left of the next steps was small, and the planner could only answer "from A to B". RAPTOR knows the
time to everywhere; one search threw the rest away.

Done (plan: docs/plans/2026-12-29-reach.md): reach.ts (one search for all stops, each minute of an hour), `/api/reach`,
the page `/reach` with web/reach-field.js (the time to any point of the map).

Verified: typecheck; 452 unit tests, random networks against a search written another way among them; build; 122 e2e
(Edge). On PID, 22 Dec, against `once` for each minute: 170,000 pairs of stop and minute, step-free too, none different.
1440 and 375 px, light and dark. Moving the slider takes about 40 ms at 1920 px.

An independent tester found no wrong time in 1.46 million, but eight faults of the page, all fixed: "How long to" left out the
walk from another stop that the map counts (1,366 of 7,244 stops from Anděl); the map's colour was too early in a strip beyond a
fast stop's longest walk; an older answer about a stop replaced a newer one; a link with a garbage date; spellings of
one name; a second search by itself while the feed was slow; no way on from a place to meet by keyboard; nothing said without Leaflet.

Next steps:
1. Being there *by* a time ("where can I live and be at work by nine?"): the mirror of arrive-by.ts has it.
2. Walks along streets, not as the crow flies: needs OpenStreetMap's footpaths, a much larger download.
3. On a phone the line about a cancelled ride can be above what is in view: say it on the way too.

## 2026-12-28: a window's search follows only what can still be in time

Why: in a profile of `/api/plan` 80% of the CPU is `Search.run`. From a busy stop an hour has about 1,400
departures to search from, and 27 of those runs find a journey.

Done: a run scans from the origin only the patterns leaving at its moment (raptor.ts, departuresIn); the
least time to the destination prunes stops (bounds.ts); the last round looks only at patterns that go near
the destination. 8 of 3,000 answers were then another way, equal in departure, arrival and changes, so a search
notes ties and looks again without the bounds when the answer has one (about 1 search in 16).

Verified on PID, 22 Dec, against the version before: 2,000 plans (`compare-journeys`) and 4,950 random plans, lists,
arrivals, earlier and later (two thirds of them step-free, a quarter with skipped trips) are identical, leg by leg. 419
unit tests, typecheck, e2e (Edge). Broken on purpose: the unit tests notice bounds that are too high, but not a
missing second look; only the comparison on PID shows that one.

Not done, by the profile: a command line `plan` is 0.57 s, about 0.4 s of it opening the feed: the walks
between stops (0.1 s, the same every day) could be kept in the cache file. Compression and ETags are on
the branch `perf2/compression`: a day's list is 4.9 MB, 0.7 MB with gzip and 63 kB with Brotli.

## 2026-12-27: less work per search

Why: a profile of `/api/plan` on PID put 95% of the CPU in `Search.run`. A third of that was copying
every stop's labels from round to round, for each departure in the window; next came binary searches
that mostly found the trip already boarded.

Done (raptor.ts): a round passes on only the stops this run improved; a trip is looked for only when the
one before the boarded trip can still be caught.

Verified: 1,500 random queries (plans and profiles, windows, step-free, skipped trips) and 120 API
answers (by arrival, earlier/later, list) on PID, 22-23 Dec: identical to before. 413 unit tests, 108 e2e
(Edge). 40 searches at once: 5.9 -> 3.4 s on a loaded laptop.

Not done: page files and answers go out uncompressed and without an ETag (first load 73 kB, 24 kB with
gzip; an answer 14-47 kB, 4-15 kB with gzip). Worth it once the server is not behind a proxy that does it.

## 2026-12-27 (scheduled run): delays stay current while the page is open

Why: next step 2 of the entry below. Step 1 (`--reload`) was measured first and left: on PID it blocks
the server for 158 ms at most, once a day, and a worker thread's result copied back still 113 ms.

Done (plan: docs/plans/2026-12-27-live-while-open.md):
- service.ts `refreshAt`: when the delays are worth asking for again; a page costs the server at most a
  twentieth of its time.
- app.js: `refresh` asks then, too; "Delays as of 08:02:12."; a ride cancelled since is marked, with
  "Show other journeys"; an open popup and the focus stay.

Verified: typecheck; 412 unit tests; build; 108 e2e (Edge). On the PID feed as of 22 Dec with a stand-in
Golemio, Anděl to Letiště: delays changed 30 s apart on the open page, and bus 191 at 08:17, cancelled
meanwhile, was marked at the next question. 1440 and 375 px: no overflow, no console errors.

Not verified: with Golemio itself.

Next steps:
1. On a phone the line about a cancelled ride can be above what is in view: say it on the way too.
2. Another feed with untimed stops, to try `interpolateTimes` on real gaps (needs the owner's approval).

## 2026-12-24: a page left open, a new date in slices, your trips

Why: next step 2 of the entry below, the README's limitation about a new date, and asking for the
same trip every day.

Done (plan: docs/plans/2026-12-24-open-page-slices-trips.md):
- When a journey should have left, the open page asks again and marks it, or shows the delay.
  API: `leftAt`, `answeredAt`.
- pieces.ts: cutting a date, its timetable, footpaths, station changes and the mirror are generators;
  service.ts runs them in slices, one date at a time, and keeps footpaths and stop names per feed.
- web/trips.js: "Your trips" (recent and pinned) in localStorage.

Verified: typecheck; 401 unit tests; build; 98 e2e (Edge). On the PID feed of 12-25 Dec:
- Longest time the server was blocked: a new date 16-33 ms (was 199-438), the first step-free one
  28 ms (was 542), the first "arrive by" on a new date 34-50 ms (was 400).
- Timetables and their mirrors on 12, 17, 20 and 25 Dec, step-free or not, are deeply equal to main's.
- On the page left open, I. P. Pavlova to Lazarská, the 02:18 journey was marked at 02:19:00, with one
  request.
- After independent testing: 150 step-free searches over 14 dates at once peak at 594 MB of heap (main
  2,913 MB; out of memory before the limit on dates in use), 144 answered and 6 refused with 503.
- 375 and 1440 px, light and dark: no overflow, no console errors.

Not verified: with Golemio itself (a late vehicle is tested with changed answers only).

Next steps:
1. Reading a new feed (`--reload`) still blocks while its cache is written or read.
2. Delays of the journeys shown aren't refreshed between departures, as the board's are.
3. Another feed with untimed stops, to try `interpolateTimes` on real gaps (needs the owner's approval).

## 2026-12-22 (second run): already left, earlier and later, icons for installing

Why: next steps 1, 2 and 4 of the entry below.

Done:
- Journeys that have already left are marked, not left out (why: the plan), on the page, in the API
  (`left`) and on the command line; "Leave now instead" when all have. Live data are asked for rides
  up to 30 minutes ago and after midnight, and last night's run of a trip is told from tonight's.
- "Earlier" and "Later" (`earlier=N`, `later=N` in the API and the URL), around.ts.
- raptor.ts: a stop reached on foot in an earlier round hid a vehicle that got there later, though
  one may only walk on from the vehicle. Found because "Later" from Zdická to Kobylisy never ended:
  a search and its mirror disagreed.
- `npm run icons`, three PNGs, manifest.
- Plan: docs/plans/2026-12-22-earlier-later.md.

Verified: typecheck; 386 unit tests; build; 86 e2e (Edge). On the PID feed of 12-25 Dec:
- Earlier and later, two steps each way, 195 random searches on 23 Dec (every journey or not, both
  directions, step-free or not): all ended; for the 26 small enough to also search from every
  departure, none of the journeys added was wrong and none was missing.
- raptor.ts against main, 600 random searches: 597 the same, 3 better (one arrives 54 minutes
  earlier), none worse; no slower in 300 searches each.
- With a stand-in Golemio making everything 5 minutes late, a bus of 19:46 wasn't "already left" at
  19:48. Page in Tokyo's and New York's time, at 1440 and 375 px, no console errors.
- The browser's own installability check has no objection on localhost.

After independent testing (same day): places within walking distance, a server blocked for 16 s by
one request, the selected journey over a reload. See the plan, "Within walking distance" and
"Bounded work". Random small networks, many of their stops within walking distance, now match a
search written another way (tests/networks.test.ts), and so do 23 walkable pairs of the PID feed.

Not verified: installing on a real Android phone (needs HTTPS or a forwarded port); Golemio itself.

Next steps:
1. Another feed with untimed stops, to try `interpolateTimes` on real gaps (download needs the
   owner's approval).
2. Mark journeys as left while the page stays open, not only when searching.
3. `--earlier` and `--later` on the command line, if wanted.

## 2026-12-22 (scheduled run): arrive by

Why: every search started from a departure time; "I have to be there by 09:00" is the other half
of what a journey planner is for. The next steps left from 12-17 were small or waited for the owner.

Done:
- arrive-by.ts: the same RAPTOR on the timetable mirrored in time says when to leave, an ordinary
  search from then says what to take. raptor.ts is unchanged.
- CLI `--arrive-by`, API `arriveBy=1`, page "Leave at / Arrive by" (radio buttons, in the URL).
- time.ts `deadline`: before 03:00 the search is on the service day before, where the evening's
  trips are (found in code review: "by 00:10" said "no journey").
- Plan and decision: docs/plans/2026-12-22-arrive-by.md.

Verified: see the PR. On the real PID feed, 300 random searches (22 Dec): none arrives late, and
from one second after each found departure nothing gets there in time.

Next steps:
1. Say on the page when a journey found by arrival has already left (or leave it out).
2. "Earlier" and "Later" buttons under the journeys, now that both directions can be searched.
3. Another feed with untimed stops, to try `interpolateTimes` on real gaps (download needs the
   owner's approval).
4. PNG icons (192 and 512 px, maskable) in the manifest, if installing the planner is wanted.

## 2026-12-17 (scheduled run): a paged board checks its request budget before the first page

Why: next step 3 of the 12-12 entry (code review). A board or journey wanting more than 100
departures is asked for in pages, one request each; with the key's window nearly full the first
pages went out, a later one was refused, the board failed anyway and the spent requests made the
next refusal likelier.

Done:
- realtime.ts: `room(n)` fails (RateLimitedError, wait until n fit) when n more requests would go
  over 20 in 8 s; `pages` checks `room(min(5, ceil(limit / 100)))` before the first page;
  `spend` is `room(1)` plus counting the request.
- README and CHANGELOG (Unreleased). Plan: docs/plans/2026-12-17-page-budget-up-front.md.

Verified: typecheck clean; 331 unit tests (2 new); build; 7/7 mutants caught. No UI change.

Known trade-off (code review nit): the journey query asks with limit 1000, so it needs room for
5 requests and can be paused right after a burst where its first page alone would have fitted.

Next steps:
1. Size the journey query's limit by what its horizon needs (fewer pages to reserve), if the
   trade-off above shows up in use.
2. Another feed with untimed stops, to try `interpolateTimes` on real gaps (download needs the
   owner's approval).
3. PNG icons (192 and 512 px, maskable) in the manifest, if installing the planner as an app is
   wanted.


## 2026-12-12 (scheduled run): live delays pause on Golemio's rate limit, and say so

Why: next step 3 of the 12-12 sprint entry. The 638-pair scan hit Golemio's limit after about
150 rides; a 429 was then treated like any failure, so every search and every 30 s board refresh
asked again (and got 429 again), and the page couldn't tell "Golemio is down" from "too many
requests, back soon".

Done:
- realtime.ts: `RateLimitedError` (a `RealtimeError` with `retryAfterMs`). A 429 pauses the
  source until `Retry-After` has passed (`retryAfterMs`: whole seconds or an HTTP date; missing
  or unreadable 8 s; capped at 60 s). A request that would be the 21st within 8 s isn't sent.
- service.ts: `live: "limited"` for that error (plan and departures); logged like other failures.
- CLI "(live delays paused: too many requests)"; page "· live delays paused (too many requests to
  PID)"; board the same plus ", timetable times".
- Plan: docs/plans/2026-12-12-golemio-rate-limit.md.

Verified: typecheck clean; 329 unit tests (6 new); build; 68 e2e (Edge; 2 extended). 12/12
mutants caught (one survived first: the message's seconds rounded instead of up; the test now
uses 17.4 s). Real server on the real PID feed (12-25 Dec) with a stand-in Golemio that always
answers 429 with `Retry-After: 30`: the Anděl board said "Updated 17:59:14 · live delays paused
(too many requests to PID), timetable times", Anděl -> Muzeum "1 journey (64 ms) · live delays
paused (too many requests to PID)", the stand-in got exactly 1 request for the board, its
refresh and the search, the log said "live: no delays (rate limited (429), paused for 30 s)";
no console errors, no horizontal overflow at 375 px.

Not verified: a real 429 from Golemio (not provoked on purpose with the owner's key); what
Golemio's 429 carries (Retry-After or not); the 8 s default covers its absence.

Next steps:
1. Another feed with untimed stops, to try `interpolateTimes` on real gaps (download needs the
   owner's approval).
2. PNG icons (192 and 512 px, maskable) in the manifest, if installing the planner as an app is
   wanted.
3. A paged board refused partway spends its first pages for nothing: check the budget for all
   its pages before sending the first (code review, 12-12).

## 2026-12-12 (sprint): the browser check on the real feed with live delays, and a fix it found

Why: next step 1 of the 12-11 entry. The features of 11-18 (way on drawn on the map), 11-20
(change at risk on the map), 11-21 ("Show stop on map"), 11-30 (the page in the feed's time
zone), the clock-change notes and PR #52's icon had only been tried on the test fixture.

Checked (Saturday 12 Dec, 11:03-11:15, fresh PID feed 12-25 Dec, Golemio key, Edge at 1440x900
and 375x812): 8 journeys (Anděl -> Muzeum, Hlavní nádraží -> Palmovka, Florenc -> Karlovo
náměstí, Palackého náměstí -> Újezd, Kotlářka -> Anděl, Smíchovské nádraží -> Sídliště
Barrandov, Radlická -> Flora, Českomoravská -> Bílá Hora), then 3 more after the fix, and the
Anděl board.
- Every ride had a live delay ("on time" to "+2 min"), status "· live delays from PID". A
  change was at risk right then in 3 of the 8 (no scan needed): one red ring and one halo each,
  the way on dotted (2 to 4 legs, 1 to 3 dots), "Show stop on map" opened the warning's popup
  and brought the map into view on the phone.
- No console errors, no failed requests, no horizontal overflow (1440/1440, 375/375) on any
  page. No clock-change note anywhere (none due). In New York and Tokyo the page showed
  Prague's date and time. `/favicon.svg` 200 `image/svg+xml`, the manifest 200,
  `/favicon.ico` 204, both pages link both.
- Board Anděl: 20 rows, live delays up to +6 min (late trams sorted by when they are expected),
  "Updated ... · live delays from PID".
- Against IDOS at 11:30: Anděl -> Muzeum the same 3 journeys (one arrival 11:51 here, 11:52
  there); Hlavní nádraží -> Palmovka the same 3 (plus a walk to Náměstí Republiky here);
  Florenc -> Karlovo náměstí metro B 11:32 -> 11:38 the same (IDOS also lists two slower
  trams); Palackého náměstí -> Újezd the same 53 + 20 arriving 11:39, changing at Arbesovo
  náměstí here, Švandovo divadlo there. Anděl board 11:30-11:41: all 27 IDOS rows match in
  line, time and platform.
- Scans of every pair of a list of stops: 638 pairs, 10 changes at risk, every one with a way
  on, no cancellations; 288 pairs twice, 7 and 11 at risk.

Found: 8 of those 18 changes at risk were from a ride 32 to 59 s late onto a change with no time
to spare. Its time said "on time" and right below it "The vehicle before is late: this change
may be missed"; the map said "the vehicle before is late" too, and named the nearest earlier
ride a whole minute late, which could be a ride before the one the change depends on.

Done:
- app.js `riskWarning` names the ride just before (the one the server compares) and how late:
  "+2 min", or "32 s" under a minute (`lateText`); "the vehicle before is late" only when its
  delay isn't known. The list's warning is the same sentence as the map's ("This change may be
  missed: tram 20 is 59 s late").
- README and CHANGELOG (Unreleased).

Verified: typecheck clean; 323 unit tests; build; 68 e2e (Edge, 2 new, 2 changed: seconds in
the list and on the map, the ride just before named over an earlier later one, unknown delay).
6/6 mutants caught (the old list sentence, no seconds, the old whole-minute search, a minute as
threshold, no capital letter, an unknown delay named). On the real feed after the fix:
"tram 20 is 59 s late", "metro B is 53 s late", "tram 13 is +1 min late" in list and popup.

Not verified: what the page says when Golemio answers 429 (the 638-pair scan hit its rate
limit after about 150 rides; the page runs were not limited); a cancelled ride (none today); the
clock-change note on the real feed (next change 28 Mar 2027, outside this feed).

Next steps:
1. Another feed with untimed stops, to try `interpolateTimes` on real gaps (download needs the
   owner's approval).
2. PNG icons (192 and 512 px, maskable) in the manifest, if installing the planner as an app is
   wanted.
3. Say "live delays unavailable" when Golemio rate-limits (429) a search, and check it with a
   real key.

## 2026-12-11 (sprint): an icon, a web app manifest and a theme colour

Why: next step 3 of the 12-11 entry. The pages linked no icon, so every load asked for
/favicon.ico and logged a 404 (the only console error in the e2e screenshots).

Done:
- `web/favicon.svg`: a route line between two stops in the page's accent blue (`--accent`),
  presentation attributes only (no inline style, so the policy it is served with can't block it).
- `web/manifest.webmanifest`: name, short_name, start_url `/`, display standalone, theme and
  background `#f6f7f9` (`--bg`), the SVG as its icon (sizes `any`).
- Both pages: `<link rel="icon">`, `<link rel="manifest">` and `theme-color` for light
  (`#f6f7f9`) and dark (`#12161c`), the pages' `--bg`.
- server.ts: both files in the static whitelist (`image/svg+xml`,
  `application/manifest+json; charset=utf-8`, `no-cache` like the rest); `/favicon.ico` answers
  204 (GET and HEAD); the policy says `manifest-src 'self'` explicitly (`img-src 'self'` already
  covered the icon).
- Found on the way: the e2e fixture never filtered favicon 404s. Headless Edge asks for the
  linked icon by itself, Playwright's headless shell (CI) doesn't, so the e2e asks for it. And
  Playwright fails any page `fetch("/favicon.ico")` while requests are routed ("Failed to
  fetch", even for a 200), so the e2e checks that one with `page.request`.

Verified: typecheck clean; 323 unit tests (5 new); build; 66 e2e (Edge, 2 new: per page, the
icon and manifest load under the page's policy, the icon decodes at 32x32, `/favicon.ico` is a
204, no console errors). 12/12 mutants caught (10 in the
unit tests: each route, content type, `manifest-src`, the 204 branch, its status and header, a
prefix match, a missing link; 2 in e2e: the board without its icon link, no 204 branch).

Not verified: installing the app from Edge or Chrome (some browsers want PNG icons of 192 and
512 px to offer it); how the icon looks in a real tab bar beyond the 32 px render.

Next steps:
1. The browser check on the real feed with the Golemio key (covers 2026-11-18, 11-20, 11-21,
   11-30 and the clock-change notes).
2. Another feed with untimed stops, to try `interpolateTimes` on real gaps (download needs the
   owner's approval).
3. PNG icons (192 and 512 px, maskable) in the manifest, if installing the planner as an app is
   wanted.

## 2026-12-11 (scheduled run): the command line and the board say when the clocks change

Why: next step 1 of 12-07. The page explained "02:30 → 02:10, 40 min", but `plan` printed the
same journey without a word, and a board on 25 Oct at 02:00 listed 02:30, 02:40 and then 02:20
"in 80 min" with nothing to say why the times went back.

Done:
- format.ts: `clockChangeText(change, "journey" | "departures")`; `formatJourney` takes the
  change and prints it under the header. cli.ts passes `clockChangeBetween` for each journey.
- service.ts: `DeparturesResponse.clockChange` (null, or the change between the board's time and
  its departures: the last, or a late vehicle looked back at before it).
- CLI `departures` prints the sentence under its heading; the board shows it in `#clock-note`
  and hides it again when a refresh has none. The page's sentence moved to `web/clock.js`,
  shared by both pages; a unit test keeps it equal to the CLI's.
- Found on the way: the night bus "02:40 -> 02:40 (60 min)" crosses the change too, so the
  existing CLI test now expects the line.

Verified: typecheck clean; 318 unit tests (5 new), also with TZ=UTC (there tests/download.test.ts failed once in five runs, in code this does not touch); 64 e2e (Edge, 2 new);
11/11 mutants caught (two board ones survived first: an empty `<p>` has no box, so
`toBeHidden` passed without the `hidden` attribute; the test now checks the property).
Screenshots at 1440 and 375 px from the built server on an all-year Prague copy of the test
feed with one more bus after the change (docs/board-clock-change.png).

Next steps:
1. The browser check on the real feed with the Golemio key (covers 2026-11-18, 11-20, 11-21,
   11-30 and the clock-change notes).
2. Another feed with untimed stops, to try `interpolateTimes` on real gaps (download needs the
   owner's approval).
3. A favicon: the pages have none, so every load logs a 404 for /favicon.ico.

## 2026-12-07 (scheduled run): the page says why "02:30 → 02:10" takes 40 minutes

Why: next step 1 of 12-03. On 25 Oct a journey can leave at 02:30 summer time and arrive at
02:10 winter time; the minutes were right, but nothing said why the times went backwards.

Done:
- time.ts: `clockChangeBetween(date, from, to, zone)` -> `{ at, before, after, minutes }` or
  undefined: equal offsets at both ends mean none (one lookup each), otherwise a bisection to the
  second. A journey that only starts or ends at the change has none; a change at midnight
  (Santiago) reads "00:00", not "00:00 (+1)".
- service.ts: `Loaded.clockChange`, and every journey of `/api/plan` has `clockChange`
  (`{ before, after, minutes }` or null).
- Page: one sentence under the journey's title ("The clocks go back from 03:00 to 02:00 during
  this journey, so it takes an hour longer than its times suggest."; forward: "an hour less").
  Screenshot: docs/clock-change-note.png.

Verified: typecheck clean; 313 unit tests (7 new), also with the machine in UTC, Los Angeles and
Tokyo; 64 e2e (Edge, 2 new); 11/11 mutants caught. Screenshots at 1440 and 375 px from the built
server on an all-year Prague copy of the test feed, 25 Oct at 02:00.

Next steps:
1. The command line and the departures board say it too (`formatJourney` under the journey; the
   board, when its window crosses the change).
2. The browser check on the real feed with the Golemio key (covers 2026-11-18, 11-20, 11-21 and
   11-30).
3. Another feed with untimed stops, to try `interpolateTimes` on real gaps (download needs the
   owner's approval).

## 2026-12-03 (scheduled run): the nights the clocks change, as the clock reads them

Why: next step 2 of 11-30. GTFS counts a service day from "noon minus 12 hours", which on the
two daylight-saving days is 23:00 (29 Mar) or 01:00 (25 Oct) by the clock. Times before the
change were shown in the timetable's terms, an hour off the clock, and a time typed in was read
in those terms too. Looking closer turned up a real bug as well: the night buses of the day
before were moved by 24 hours into the next day, but the day before a change is 23 or 25 hours
long, so on those two mornings every night bus from the evening before ran an hour early (March,
at times the clock never shows) or late (October).

Done:
- time.ts: `serviceDayLength`, `clockFor(date, zone)` (a time of the day's timetable -> "02:30",
  "(+1)"/"(-1)" for another date, plain arithmetic when no clock change is within a day before
  and two after, `Intl` around a change) and `clockSeconds` (a time read off the clock -> the
  timetable's seconds; a time shown twice is the first, a skipped one is the hour after, as
  JavaScript's Date reads it).
- gtfs.ts `feedForDate`: the day before's trips are moved by its real length in the feed's zone.
- service.ts: `Loaded.clock` turns every time of an answer (journeys, legs, passed stops, the
  way on, avoided rides, boards, the echoed `time`) into the clock's; `when` reads `time` off the
  clock; live delays for journeys use the day's real length (the 25th hour on 24 Oct counts).
- CLI: `--time` read off the clock, journeys printed on it (`formatJourney`/`formatLeg` take a
  clock, the timetable's by default).

Verified: typecheck clean; 306 unit tests (16 new in tests/clock-change.test.ts on a copy of the
test feed running all year in Prague's zone with an EARLY bus at 01:30-02:10 and a NIGHT bus at
26:40-27:40), also with the machine in UTC, Los Angeles and Tokyo; 60 e2e (Edge) passed.
Mutations, 17 of 17 caught (24-hour shift, request time on the timetable, each kind of time in
the answer on the timetable, second of a repeated time, skipped time an hour early, the slow
path dropping the day, the fast path on change days or ignoring a change before or after, CLI
input and output, the 24-hour live horizon). Screenshots via a temporary Playwright spec (deleted)
on that feed for 25 Oct at 02:00: the journey "02:30 → 02:10, 40 min", the board "02:30 30 min,
02:40 40 min" on desktop and at 375 px. (preview_start was declined in this unattended run.)

Not verified: the real PID feed on a change night (the downloaded feed doesn't reach 28 Mar
2027; a feed published around then would).

Next steps:
1. Say why on the page: on a change night a journey like "02:30 → 02:10" needs a note ("clocks
   go back at 03:00: 02:10 is winter time"); the API could flag the times after the change.
2. The browser check on the real feed with the Golemio key (covers 2026-11-18, 11-20, 11-21 and
   11-30).
3. Another feed with untimed stops, to try `interpolateTimes` on real gaps (download needs the
   owner's approval).

## 2026-11-30 (scheduled run): the pages take today and now in the feed's zone

Why: next step 2 of 11-26. The server took "today" and "now" in the feed's zone, but the pages
filled in the form and asked for the board with the device's date and clock in the device's
zone. A phone still set to London or New York planned for the wrong hour (or the wrong day after
Prague's midnight), and the board counted "in N min" from a local reading of the server's time.

Done:
- `web/clock.js` (an ES module both pages import, served at `/clock.js`): `clockIn(instant,
  zone)` -> `{ date, time }` on the zone's clock with `Intl.DateTimeFormat` (h23, the minute
  shown, not rounded); `isZone`/`zoneOrDevice` fall back to the device's zone for a zone the
  browser doesn't know. `web/clock.d.ts` types it for the unit tests.
- Journey page: the form starts on the device's clock and is filled in again in the feed's zone
  when `/api/feed` (or a search's `feed`) names it, but never over a date or time from the URL,
  one typed by hand, or the one a search already ran with. A search in the URL without a date or
  time waits for the zone. The footer's "ended"/"starts" check and "loaded" time use the zone.
- Board: asks `/api/feed` once for the zone before its first board for now (a planned board
  learns it from its own answer), sends now on that clock, and keeps the zone of each answer
  (a reload may bring a new feed). "Updated" is on the feed's clock.
- API: `DeparturesResponse.at`, the board's instant (ISO, UTC) from `instantOf`; the board counts
  down from it instead of reading `date`+`time` in the device's zone.

Verified: typecheck clean; 290 unit tests (7 new in tests/clock.test.ts, 1 new + 2 `at` checks in
tests/time-zone.test.ts, incl. 24:05 and both daylight-saving days); 60 e2e (Edge) passed, the
58 of the first version twice in a row. One run of the whole suite once saw "Updated 07:50:12"
in stop-links' "planned board switches to now" (the 0\d pattern allows 9 s); it passed 5 of 5
alone and in the next two full runs: load, not this change (that path makes no new request).
New e2e/feed-zone.e2e.ts runs the browser in America/New_York with Prague in the answers: form at
00:30 on the 11th, URL search waits, hand edits and a search already made are kept, footer
"ended" a day earlier than New York thinks, board asks 07:58 and shows "2 min". Mutations, 9 of
9 caught: form in the device zone, URL search not waiting, hand edits overwritten, a search's
date overwritten, footer today in the device zone, no refill when the zone arrives, board now in
the device zone, countdown from local `date`+`time`, "Updated" in the device zone.

Not verified: a real phone set to another zone, and the live PID feed in the browser (the demo
start was not tried in this unattended run). To check: `node --env-file-if-exists=.env
dist/bin.js serve --gtfs data/pid`, set the device or the browser's sensors to another zone, open
/ and /departures?stop=Anděl.

Next steps:
1. The browser check on the real feed with the Golemio key (covers 2026-11-18, 11-20, 11-21 and
   this run).
2. Show times on the two daylight-saving nights as the clock reads them (the timetable's 01:30
   on 25 Oct is 02:30 by the clock): `wallClock` already does the conversion.
3. Another feed with untimed stops, to try `interpolateTimes` on real gaps (download needs the
   owner's approval).

## 2026-11-26 (scheduled run): the feed's time zone, and daylight saving

Why: "today" and "now" (a plan or board without `date`/`time`, the CLI's defaults, the "is this
board for now?" check for live delays) came from the machine's own clock and zone. On a server
or CI runner set to UTC the planner was an hour or two behind Prague, and after 23:00 UTC it was
on yesterday's date. Also, a board asked for at 24:05 sent Golemio `timeFrom=<same date>T00:05`,
a day too early. The README listed "no daylight-saving corrections" as a limitation.

Done (API and CLI; the page is unchanged):
- `readTimeZone` (gtfs.ts): `agency_timezone` from `agency.txt` (first zone the runtime knows),
  kept in `CompiledFeed.timeZone` and in the binary cache (format 5; `agency.txt` is now part of
  the fingerprint). Feeds without one use this machine's zone, as before.
- time.ts: `serviceDayStart` (noon minus 12 h in the zone, found from the offset at noon, so on
  29 Mar 2026 it is 23:00 the evening before and on 25 Oct 01:00), `serviceSeconds`,
  `instantOf`, `wallClock` (the timetable's 24:20 -> the next day's 00:20), `dateIn`,
  `zoneOffset`, `isTimeZone`, `localZone`, all with `Intl.DateTimeFormat` (no dependency).
- `Planner.when` gives the date and time of a request (today and now in the feed's zone, in the
  timetable's terms); `liveWanted`, `liveFor` and `liveForJourneys` measure in the zone and send
  Golemio `wallClock` times. `FeedInfo.timeZone` tells API clients which zone it is.
- The CLI takes today and now in the feed's zone too.

Verified: typecheck clean; 282 unit tests (19 new in tests/time-zone.test.ts) pass with the
machine in Europe/Prague, UTC, America/Los_Angeles and Asia/Tokyo (`TZ=...`); 54 e2e (Edge)
passed three runs in a row. (`TZ=UTC` e2e on Windows fails 6 departures tests on main too: Edge
ignores `TZ`, so the page and the server are in different zones there; CI has both in UTC.)
Mutations, 11 of 12 caught: day start at local midnight, today in the machine zone, old Golemio
`from`, `liveWanted`/`liveForJourneys` in the machine zone, no zone validation, last zone wins,
cache dropping the zone, feed zone ignored, CLI in the machine zone, date parsed after opening
the feed. Left: the second offset correction in `serviceDayStart` (equivalent for every real
zone: clocks change at night, so the offset at 12:00 UTC is the one at local noon).

Next steps:
1. The browser check on the real feed with the Golemio key (covers 2026-11-18, 11-20, 11-21).
2. The page: take its default date and time (and the board's "now") in `feed.timeZone`
   instead of the device's zone, for a phone still set to another zone.
3. Show times on the two daylight-saving nights as the clock reads them (the timetable's 01:30
   on 25 Oct is 02:30 by the clock): `wallClock` already does the conversion.
4. Another feed with untimed stops, to try `interpolateTimes` on real gaps (download needs the
   owner's approval).

## 2026-11-21 (scheduled run): "Show stop on map" under the warning

Why: next step 2 ("tapping the warning in the list centres the map on the ring"). The ring was on
the map, but from the list one had to find it: on a phone the map is under the list, at the
whole journey's zoom.

Done (web only, no API change):
- `riskLine` (app.js): the warning under a cancelled ride or a change at risk ends with a "Show
  stop on map" button (a link's look, normal weight under the bold red text). It selects the
  journey, zooms to the ring at street level (zoom 17, or closer if the map already is), opens
  the ring's popup (the warning and the departures link) and scrolls the map into view.
  `riskRings` keeps the selected journey's rings by leg index; `drawRisk` returns its ring.
- Found while testing: Leaflet ignores a zoom asked for during its zoom animation, so the button
  (and the old "Show on map") did nothing when selecting the journey first fitted the map with an
  animated zoom, or right after a search. Now `select(index, { fit: false })` leaves the map for
  the button to move, and `whenStill` waits a frame and, if a zoom animation is running, for its
  `zoomend`.
- `prefers-reduced-motion`: the buttons and the fit on selecting a journey jump instead of
  animating; the scroll to the map is instant.
- e2e: 6 new (zoom 17 + centred + popup; cancelled ride from the keyboard, focus kept; no zoom
  out of a closer view; reduced motion for the button and for selecting a journey; phone scroll;
  both buttons with a zoom animation in the way), 3 texts updated, "Show on map" test reads
  after `expect.poll` instead of a fixed 400 ms wait. The zoom is read from Leaflet's
  `.leaflet-proxy` (scale 2^(zoom-1), set at each move's end): the tiles kept the old level a
  while and gave flaky reads.

Verified: typecheck clean, 263 unit, 53 e2e (Edge) passed, twice in a row; journey-delays.e2e.ts
105 of 105 over 5 repeats. Mutations, 9 of 10 caught: never zooming out (only once that test
ran with reduced motion: `expect.poll` had passed on its first sample, before the animation),
always animating, no popup, no scroll, click bubbling to the journey, not selecting, fitting
first for the ring, not waiting for the animation, fit ignoring reduced motion. The one left,
fitting first before "Show on map", is equivalent now (`whenStill` waits for that fit too; it
only saves an animation). Screenshots via a temporary Playwright spec (deleted): desktop light
and 375 px dark after the click, ring and popup in view.

Not verified: real PID journeys in the browser (starting the demo was declined in this unattended
run). To check: `node --env-file-if-exists=.env dist/bin.js serve --gtfs data/pid`, plan across a
busy change in the evening rush (e.g. Anděl -> Letiště), press "Show stop on map" on a phone.

Next steps:
1. The browser check on the real feed with the Golemio key (covers 2026-11-18 and 2026-11-20
   too).
2. Open PR #43 (feed names in map tooltips as text) waits for the owner: merge it or close it.
3. Another feed with untimed stops, to try `interpolateTimes` on real gaps (download needs the
   owner's approval).

## 2026-11-20: map tooltips show feed names as text

Why: Leaflet puts a string tooltip in as HTML, and the journey lines, passed-stop dots, leg start
dots, end dot and the way on's lines and dots all passed template strings with stop and line
names from the GTFS feed. A name like `<b>X</b>` became markup (the CSP limits the harm, but it
was still unsafe). Only the risk ring already passed an element.

Done (web only): every `bindTooltip` in app.js now gets `el("span", "", text)`, which sets
`textContent`. departures.js has no tooltips.

e2e: 1 new (a stop renamed `<b>X</b>` and a line `<i>300</i>` show literally in the end dot's and
the line's tooltips, with no `b`/`i` element); it fails on main ("08:30 X").

Verified: build clean, 263 unit, 48 e2e (Edge) all passed.

## 2026-11-20 (scheduled run): the change at risk, marked on the map

Why: next step 2 ("highlight the ride at risk on the map"). The list said a change might be
missed, but on the map the stop where it happens looked like every other change.

Done (web only, no API change):
- `riskWarning(legs, i)` and `drawRisk` (app.js): where a ride with `changeAtRisk` or
  `canceled` is boarded, a red ring (`risk-stop`, stroke from `--error`, so it follows dark mode)
  over a soft halo (`risk-halo`, not clickable), drawn after everything else so no line or dot
  covers it. Tooltip "08:08 Bravo (2) · this change may be missed: tram 1 is +2 min late": the
  nearest earlier ride with a delay of a whole minute or more, else "the vehicle before is late";
  a cancelled ride says "bus 300 is canceled" (and only that, as the list does).
- On a phone a tap opens the popup, not the tooltip, so the popup starts with the warning
  (fixed light-theme red: Leaflet's popups are white in both themes). The tooltip sits above the
  dot and wraps (`risk-tooltip`): the first screenshot at 375 px had it running off the map.
- Fixed a flaky test on the way: "draws a cancelled ride faded" read the lines' boxes after a
  fixed 400 ms wait for Leaflet's zoom and failed 6 of 12 repeats on main (1.5 px outside the
  map, mid-animation). It now asks again until the map has settled (`expect.poll`): 16 of 16.
- e2e: 4 new (ring + halo, drawn last, red, tooltip, at the way on's boarding dot, gone on
  another journey; cancelled; no delay to name; popup and tooltip on a 375 px phone), 1 count
  updated (9 -> 11 paths).

Verified: typecheck clean, 263 unit, 47 e2e (Edge) all passed; journey-delays.e2e.ts 75 of 75
over 5 repeats. Mutations, 5 of 5 caught: the fallback left out of the map's bounds (the
polled test still catches it), cancelled not marked, an on-time vehicle blamed, every ride
marked, no red style. Screenshots via a temporary Playwright spec (deleted): desktop light,
375 px dark with tooltip and popup, look right.

Not verified: real PID journeys with live delays in the browser (needs the Golemio key and the
live server, not started in this unattended run). To check: `node --env-file-if-exists=.env
dist/bin.js serve --gtfs data/pid`, plan across a busy change in the evening rush (e.g. Anděl ->
Letiště), select a journey with a warning and look at the ring on a phone.

Next steps:
1. The browser check above, on the real feed with the Golemio key (covers 2026-11-18 too).
2. Tapping the warning in the list centres the map on the ring (as "Show on map" does for the
   way on).
3. Another feed with untimed stops, to try `interpolateTimes` on real gaps (download needs the
   owner's approval).

## 2026-11-18 (scheduled run): the way on, drawn on the map

Why: next step from the list ("draw the fallback on the map"). Under a change at risk or a
cancelled ride the list said how to go on, but the map showed only the journey that may not
work: where the way on goes (another stop, a walk to another platform) had to be read.

Done (web only, no API change):
- `draw()` draws `journey.fallback.journey` first, dotted (`1 10`, round caps) in each line's
  colour, walks thinner (`1 7`) in grey, class `fallback-leg`, so the journey's own lines lie
  over it where they share a street; a dot where each of its rides is boarded (`fallback-stop`,
  tooltip "If you miss it: 08:18 Bravo (2)" / "Instead: ...", popup with the departures link).
- A cancelled ride is drawn faded and broken (opacity 0.35, `12 8`, class `canceled-leg`,
  tooltip "bus 300 (canceled)").
- The map fits the journey and the way on; "Show on map" (a button styled as a link, after
  "Search from there", only when there is a way on) selects the journey, fits the map to the way
  on alone and scrolls the map into view (on a phone it is under the list).
- e2e (4 new, 2 texts updated): dotted line + boarding dot, drawn first, tooltip, gone for a
  journey without a fallback; "Show on map" selects and centres on the way on, the whole journey
  again on a click; a cancelled ride faded, the way on (ride, walk, ride) inside the map; no
  button without a way on.

Verified: typecheck clean, 263 unit, 43 e2e (Edge) all passed. Mutations: no zoom in "Show on
map" and fallback left out of the map's bounds, both caught (the second only after the test's way
on got a detour east: the test feed's stops all lie on one meridian, inside the padding).
Screenshots via Playwright on the test feed (desktop light, 375 px dark) look right.

Not verified: real PID journeys with live delays in the browser. Starting `transit-raptor-live`
was declined in this unattended run. To check: `node --env-file-if-exists=.env dist/bin.js serve
--gtfs data/pid`, plan across a busy change in the evening rush (e.g. Anděl -> Letiště), pick a
journey with "If you miss it", look at the dotted line and "Show on map" on a phone.

Next steps:
1. The browser check above, on the real feed with the Golemio key.
2. Highlight the ride at risk on the map too (e.g. a warning dot at the change), not only in
   the list.
3. Another feed with untimed stops, to try `interpolateTimes` on real gaps (download needs the
   owner's approval).

## 2026-11-16 (interactive): times for stops the feed gives none

Why: next step, picked by the user. Stops without times took the previous stop's departure,
"never too early" said the comment; for getting off there it is the earliest the vehicle could
be there, so a change could look possible when it isn't. GTFS asks for interpolation.

Done:
- `interpolateTimes` (gtfs.ts): each stretch of untimed stops between two timed ones gets times
  in proportion to the distance from the stop before: `shape_dist_traveled` where every stop
  of the stretch has it and it doesn't go back, else straight lines; equal steps if the stops
  are all in one place. After the last timed stop, or before a time that goes back: the last
  departure, as before. Whole seconds. The first stop must still be timed (the trip's error).
- Cache FORMAT 4 (cached feeds hold the filled-in times).
- Tests: interpolate.test.ts (11: straight lines, shape distances and when not to use them,
  from where the shape starts, stretches, one place, rounding, after the last time, a wait at
  the stop before, only the trip's own times, the first stop's error). Three tests expected
  the old fill-in at the test feed's Bravo (2) (08:20 -> 08:21:15). 263 unit, 39 browser.

Verified:
- PID times every stop: compare-journeys against main, 2,000 of 2,000 identical.
- On PID's real times (a fifth of the trips), blanked and filled again, error against the
  published times:

  | kept | shape distances | straight lines | before (previous departure) |
  |---|---|---|---|
  | every other stop | median 15 s, p90 43 s; 1.3% over a minute early | 16 s, 47 s; 2.1% | 60 s, 180 s; 46.6% over a minute early |
  | every third stop | 18 s, 50 s; 2.3% | 20 s, 57 s; 3.6% | 120 s, 240 s; 71.7% |

- Mutations, 9 of 10 caught; one survived first (distances not counted from the stretch's
  start: the test's shape began at 0), now tested; the one left (filling a trip already
  marked as an error) changes nothing used.

## 2026-11-16 (interactive): the departures board's flaky countdown test

Why: next step 3, picked by the user. "counts down, drops what has left, and asks again every
30 s" failed twice in full local runs and never alone.

Found: the board plans its next refresh 30 s after an answer comes in. The test moved the
page's clock on as soon as the refresh request had gone out; when the answer came after that
(a busy machine), the 30 s started after the clock had already moved, and the third request the
test waited for never came. It didn't fail in 40 + 3 x 6 loaded runs, but holding the second
answer 1.5 s made it fail every time: the page was right, the test wasn't.

Done:
- The test waits for "Updated" to change (written in the same step as the next refresh is
  planned) before moving the clock on.
- New test: the second answer is held until the test lets it go; no refresh 30 s after the
  request, one 30 s after the answer. It fails if the page plans from the request (checked).
- Other clock tests: the board drops what has left by the clock at each drawing, so a late
  answer can't bring it back; the planned board asks nothing.

Verified:
- departures tests 10 x 9 (90) with 12 and 16 workers; the whole suite 3 x 5 (195 each),
  all passed. With 24 workers, 3 of 195 timed out in goto/click (30 s, other tests): the
  machine overloaded with 24 browsers, not a race.

## 2026-11-16 (interactive): a faster planner, and compare-journeys in parallel

Why: next step, picked by the user. compare-journeys took ~39 s for 2,000 queries on PID.

Found (CPU profile, 500 queries): loading is under 0.5 s a side; the rest is the search,
8.4 ms a query. In it: building each round's pattern queue from `stopPatterns` (arrays of
objects) and a Map, the footpaths (objects too) and the Set of marked stops took about half;
allocating and filling the labels (6 rounds x 8 arrays x 20 k stops) a fifth.

Done:
- raptor.ts: stop patterns and footpaths as flat typed arrays, built once per timetable
  (`flat`, a WeakMap); marked stops in `Marks` (a typed set that keeps the order a Set does, so
  ties are broken as before); the queue as two typed arrays in first-met order; the labels of
  finished searches reused (`takeLabels`/`giveBack`, `Search.release`; only `arrival` and
  `rideArrival` are reset, the rest is written with them).
- compare.ts: `planQueries` (one side's answers as plain data) and `compareResults`;
  `compareJourneys` is the two together. scripts/compare-journeys.mjs plans each side in
  `--jobs` worker threads (default 4), both sides at once; the first worker of a side opens
  the feed alone (it may write the cache), the others after it.
- Tests: searches one after another answer as each alone (labels reused, plans and profiles,
  both orders); walking from the start is never worse than starting a walk later; answers
  planned apart (structured clones) compare as the sides do. 253 unit tests.

Verified:
- compare-journeys against main: 2,000 + 1,000 (17 Nov) + 1,000 step-free journeys, all
  identical. The report is byte for byte the same as the old script's with a base that differs
  (before the chained-walk fix: 31 differences), with --jobs 1 and 4.
- Mutations, 9 of 10 caught; the one left (not clearing the marks after building the queue)
  only scans more, with the same answers.
- Times (PID, 16 Nov, warm caches): one query 9.3 -> 4.1 ms median, a 60-minute window 11.7 ->
  5.5 ms; compare-journeys 2,000 queries 38.7 s -> 5.0 s (4 jobs; 11.8 s with 1).

## 2026-11-16 (interactive): journeys planned around cancelled trips

Why: next step 1, picked by the user. A journey could still lead with a ride that won't run;
only its fallback went around it.

Done:
- `Planner.plan`: after asking about the journeys' rides, the trips live data say are
  cancelled are skipped (`Query.skip`, from #35) and the search runs again, at most `REPLANS`
  (2) more times; each new set of journeys is asked about in turn (its rides may board at stops
  not asked yet). Without live data, nothing changes. Fallbacks skip those trips too, even when
  the last question no longer mentions them.
- `PlanResponse.avoided`: the rides gone around (mode, line, headsign, from, departure), each
  trip once (`cancelledRides`). Page: "Planned around a cancelled trip: ..." under the status,
  cleared by the next search, a failed one too.
- A cancelled ride can still show (with its fallback) when the searches run out, or for rides
  over an hour ahead (no live data for them); the fallback tests now give fallbackFor the
  timetable's journeys directly.
- Tests: around one, around a chain (the 08:08 and then the 08:18 bus), nothing to avoid,
  lists, a trip once, a fallback skipping a trip known from an earlier round; the page's
  note. 250 unit, 38 browser.

Verified:
- Mutations, 10 of 10 caught (REPLANS 0 and 1, no skip in the search, any live entry counted
  as cancelled, nothing listed, the fallback without the earlier skips, the page's reset, call
  and wording). Three survived first: two got tests, one was a redundant check (the map keyed by
  trip already lists each once), now removed.
- Real key (a real trip marked cancelled in the real live data; Golemio had none): Kobylisy ->
  Anděl 12:05, metro B 12:21 at Florenc cancelled: planned again to metro B 12:25 -> Anděl
  12:33, IDOS's next one after 12:21; 2 questions to Golemio.

## 2026-11-16 (interactive): past Golemio's 100 departures

Why: next step 1, picked by the user. Golemio's departureboards answers at most 100
departures whatever `limit` asks (raw API: limit 50, 100, 101, 1000 gave 50, 100, 100, 100).
At Anděl that is ~37 minutes of the hour journeys ask about.

Found (raw API, Anděl, 11:39): the window goes by when vehicles are expected, the order by the
timetable. A page from 12:07 began with a late vehicle of 11:56. Paging from the last
scheduled time, with no overlap, got 198 of the 199 departures one request per stop gives.

Done:
- `GolemioRealtime`: a query wanting more than `PAGE` (100) asks again while answers are full,
  from 5 minutes (`PAGE_OVERLAP`, for vehicles running early) before the last answer's last
  scheduled time to a minute past the end; at most `MAX_PAGES` (5) requests; stops at the
  limit, when a page doesn't move on (all one minute) or reaches the end. A departure on two
  pages keeps the first. A failing page fails the whole (nothing half kept). The cache key
  includes the limit.
- Tests: 6 (pages and their parameters, overlap kept from the first, a full answer counted by
  what was sent, one request when not full or at most 100 wanted, the limit / 5 pages / no
  progress, a failing page). 245 unit tests.

Verified:
- Mutations, 11 of 11 caught (two survived first: a redundant `limit > 100` check, now gone,
  and counting a full answer by what could be read, now tested).
- Real key, against one request per stop: Anděl 202 of 202 in 3 requests, Karlovo náměstí 190
  of 190 in 3, Florenc 155 of 155 in 2 (a few delays changed between the two askings).
- Real journey questions (48 plans, 24 place pairs, lists and not): 19 had been cut at 100;
  the biggest now gets 258 departures in 4 requests; none reached 5 pages. 44 stops at once
  (797 departures) would: 5 pages give 220, as each page repeats ~5 minutes; journeys don't
  ask that much.

## 2026-11-16 (interactive): a fallback for a cancelled ride

Why: next step 1, picked by the user. A cancelled ride said so, but not how to go on; a search
from its stop at its time would have boarded it again.

Done:
- RAPTOR: `Query.skip` (GTFS trip ids). Boarding passes over them to the next trip of the
  pattern (`Search.catchable`); without it nothing changes (compare-journeys against main:
  1,000 of 1,000 identical).
- `fallbackFor` takes the first ride that is cancelled or whose change is at risk
  (`reason` "canceled" or "late"). After a ride: from where it leaves one, at its arrival with
  its delay, as before. A cancelled first ride: from every stop the search started from (the
  place, `platform` ""), at the journey's departure. Every trip live data say is cancelled is
  skipped, in late fallbacks too.
- Page: "Instead: ..." under "bus 300 at 08:05 is canceled".
- Tests: RAPTOR's skip; a cancelled second ride (the bus at 08:18, not the cancelled 08:08 one
  there would be time for); late and cancelled; a cancelled first ride, from the place and not
  its platform; another cancelled trip skipped; browser text. 239 unit, 37 browser.

Verified:
- Mutations, 11 of 11 caught. One survived first (the cancelled first ride's platform), since
  Alpha has no platform code in the test feed; an assertion from Bravo now catches it.
- No cancelled trip in Golemio this morning (25 stations, 11:20), so a real trip was marked
  cancelled in the real live data. Kobylisy -> Anděl, metro B at Florenc 11:37 cancelled:
  fallback metro B 11:41 -> Anděl 11:49, as IDOS's next connection. Karlovo náměstí -> Ládví,
  tram 10 at 11:50 (platform A) cancelled: first the fallback searched only from platform A
  and arrived 12:15, while IDOS has 12:11 (metro B 11:53 from the same place); now it starts
  from the whole place: tram 22 from platform B at 11:50 (in IDOS too), at Ládví 12:11.
- Found on the way: Golemio's departureboards gives at most 100 departures, whatever `limit`
  says. At Anděl that is ~37 minutes, not the hour journeys ask for: rides further on at the
  busiest stations get no delay (null: shown as unknown, not wrong).

## 2026-11-15 (interactive): if a change at risk is missed

Why: next step 1, picked by the user. A journey said "this change may be missed" but not what
to do then.

Done:
- `fallbackFor` (service.ts): for the first change at risk of a journey (not a cancelled ride,
  which says so itself), plan again from the stop where the late vehicle leaves one, from its
  expected arrival there (timetable + delay), to the same destination, on the same timetable
  (step-free too) and with the same number of changes; of the journeys found, the one that
  arrives first. The vehicle that may be gone isn't counted on: it leaves, as late as it is,
  before one can be at it. Its rides get the live delays already asked for (the stop of the
  missed change was asked about for the whole hour).
- `JourneyJson.fallback` (only when a change is at risk): `leg`, `from`, `at`, `journey` (or
  null), `later` (minutes against the planned arrival).
- Page: a line under the warning, and "Search from there", which searches from that stop at
  the time the fallback leaves (not at the time one gets off: from the stop's name, that would
  offer the missed vehicle again from another platform; the browser test caught it).
- Tests: 6 unit (Bravo: tram 1 2.5 min late, the next bus 200 at 08:18, 10 min later; none
  without a risk; the next bus's own delay; nothing more after the last bus; not for a
  cancelled ride; the earliest arrival over fewer changes), 2 browser. 235 unit, 36 browser.

Verified:
- Mutations, 9 of 9 caught (no delay in the start time, fewest changes instead of earliest,
  cancelled rides, no live data for the fallback, the wrong stop in `from` and in the search,
  the link's time, the "later" text, the line under every ride).
- Real key, Sunday 22:08: 160 journey lists, 24 with a change at risk, each with a fallback.
  Checked against IDOS: Flora -> Petřiny, tram 11 +64 s, metro A at Muzeum 22:17 at risk:
  fallback 22:27 -> 22:41, IDOS's next connection from Muzeum after 22:17 (metro every 10
  min). Karlovo náměstí -> Ládví, tram 6 +2 min, metro C 22:40 at risk: fallback 22:50, as
  IDOS (which shows the arrivals a minute later, as for the planned journey too). On the
  page, the link found the same 22:50 metro from I. P. Pavlova.

## 2026-11-15 (interactive): trains' tracks from live data

Why: next step 2, picked by the user. Trains have no platform in the timetable (734 train stops
without a code); the board's Platform column was empty for them.

Golemio (looked at with the user's key, Praha hlavní nádraží, Sunday 20:52): `stop.platform_code`
is the train's track with its part ("4J", "3S", "7J"), or null until it is given; for the
other modes it repeats the timetable's code.

Done:
- `LiveDeparture.platform` (a non-blank string, trimmed, or null). Boards: `platform` is the
  live one where known, and `platformLive` says it came from live data and differs from the
  timetable (shown in bold, title "Track for today, from live data"). Journeys: the stop where
  one gets on a ride takes the live platform too.
- Found on the way: Golemio gives R19 (Brno, waiting at its first stop) -3 min, which the board
  showed as "-3 min" and "now" two minutes before it left; IDOS says "no delay". PID's vehicles
  don't leave early, so negative delays are now 0, read once in realtime.ts (board, journeys
  and the change-at-risk check all follow).
- Tests: realtime (track parsing, a blank one, an early vehicle), boards and journeys with a
  live platform, the page's bold track. 229 unit, 34 browser tests.

Verified:
- Mutations, 7 of 7 caught (no trimming, no live platform, timetable platform always,
  platformLive on any live data, journeys without it, the page without the class, no clamp).
- Real key, against IDOS's train departures at Praha hl.n. (20:55): S8 4J, R19 3S, S7 3J, S22
  7S, S9 7J: the same 5 tracks. R21 and R15 have a track in IDOS (6S, 5S) but not yet in
  Golemio: their column stays empty until Golemio has it. After the clamp: R19 "on time",
  "2 min", 3S, as IDOS. A journey Praha hl.n. -> Praha-Vysočany: S22 from track 7S.

## 2026-11-15 (interactive): metro platforms the feed leaves without a code

Why: next step 2, picked by the user. On the board, Florenc's metro departures had an empty
Platform column (Anděl's had 1 and 2).

Found (PID feed, 16 Nov): stops with departures and no platform_code are 14 metro platforms
(Muzeum A and C, Můstek A and B, Florenc B and C, Nádraží Veleslavín) and 734 train stops
(trains get their track on the day). Metro platforms have boarding areas (location_type 4)
named "Kolej 1", "Kolej 2 - Start" and so on. Where a platform has both, the code equals that
track number at 106 of 108 platforms; Vysočanská has them crossed (code 2, areas "Kolej 1").

Done:
- `compileFeed`: a platform without a code takes the track number its boarding areas all name
  (`tracksFromAreas`); a code the feed gives is kept; areas naming different tracks, or none,
  leave it empty. Cache FORMAT 3 (the old cache is read once more from CSV and rewritten).
- Tests: `platform-codes.test.ts` (4, on a copy of the test feed with named areas).
  227 unit tests.

Verified:
- All 14 platforms get a code. Against IDOS's departures, 16 Nov 08:00: Florenc metro B Zličín
  M1B / Černý Most M2B, C Letňany M1C / Háje M2C; Muzeum A Depo Hostivař and Skalka M1A, Nemocnice
  Motol and Petřiny M2A, C Letňany M1C, Háje M2C: the same numbers on our board. Můstek and
  Nádraží Veleslavín follow the same rule (A towards Depo Hostivař 1, B towards Zličín 1).
- compare-journeys against main: 1,000 of 1,000 journeys identical.
- Mutations, 3 of 3 caught (no "all agree" check, overwriting the feed's codes, accepting areas
  not named after a track).

## 2026-11-15 (interactive): live delays in journeys

Why: picked by the user. The departures board had live delays; a planned journey didn't say
that its first bus is 4 minutes late, or that the change it relies on may be missed.

Done:
- `Planner.plan()`: the rides of all the journeys found that leave within the next hour (from
  5 min ago) get Golemio's delay at the stop where one gets on: one question for all those stops
  (`liveForJourneys`; the board and the journeys share `ask()`: errors give no delays, logged at
  most once a minute). Not on another day than the journey's (after midnight, the previous
  day's night journeys get none).
- `journeyJson`: per ride `delay`, `canceled`, `changeAtRisk`. A change is at risk when the
  ride before, as late as it is now (taken to last to where one gets off), plus the walks
  between, arrives after this ride leaves with its own delay; an early ride counts as early
  (first version ignored early departures; it makes a change harder, so now it counts). Only
  the walks of that change count, not earlier ones.
- Page: "+3 min" / "on time" under a ride's time, a red line "The vehicle before is late: this
  change may be missed" or "bus 300 at 08:05 is canceled", "· live delays from PID" in the
  status line.
- Tests: `journey-delays.test.ts` (7), `e2e/journey-delays.e2e.ts` (3). 223 unit, 34 browser
  tests.

Verified:
- Mutations, 13 of 13 caught (5 first missed; tests added, and the early-departure bug found).
- With the user's key, Sunday 15 Nov 20:31: 5 journeys (Anděl -> Letňany, Palmovka -> Karlovo
  náměstí, Kobylisy -> Náměstí Míru, Sídliště Barrandov -> Palmovka, Dejvická -> Spořilov),
  11 rides: every delay equal to Golemio's raw departure board for the same stop, line and time
  (0 to 149 s; a tram not yet out: null and "n/a"). No change was at risk that evening; the
  page showed "on time" under each ride and "live delays from PID".

## 2026-11-15 (interactive): live delays on the departures board

Why: next step 1, picked by the user. The board showed timetable times; IDOS shows the delay
of each departure.

Source: Golemio's PID API (`GET /v2/pid/departureboards`, OpenAPI at
api.golemio.cz/pid/docs/openapi/): `ids` = GTFS stop ids, `timeFrom` (Prague time),
`minutesBefore` (at most 30), `minutesAfter`, `limit`, `mode=departures`; key in the
`X-Access-Token` header; 20 requests per 8 s per key. Each departure has `trip.id` (GTFS
trip_id), `stop.id`, `delay {is_available, seconds}`, `trip.is_canceled`, `trip.is_at_stop`.

Done:
- `src/realtime.ts`: `GolemioRealtime` (ids sorted so the same stops make the same request,
  20 s cache, requests in flight shared, failures not cached, 4 s timeout, RealtimeError with a
  reason: 401 = key refused); `liveKey(trip, stop)`.
- `Planner.realtime`; `departures()` asks only for a board within 5 min of the server's clock,
  then also looks 15 min back in the timetable and keeps vehicles due before now that are late
  and not cancelled; sorted by expected time. New fields: `delay`, `canceled`,
  `expectedMinutes`, `live: on | off | error`. A failing source: the timetable, logged at most
  once a minute.
- CLI: `GOLEMIO_API_KEY` (and `GOLEMIO_API_URL`, for tests or a proxy) from the environment for
  `serve` and `departures`; `serve` says whether live delays are on, never the key;
  `departures` prints "+2 min", "on time", "CANCELED" and "(live)".
- Page: "+2 min" (red) / "on time" after the time, cancelled rows struck through, countdown to
  the expected time, "Updated 13:37:52 · live delays from PID" or "... unavailable".
- `.env` and `.env.*` in .gitignore; launch config `transit-raptor-live` (port 8099,
  `node --env-file-if-exists=.env`).
- Tests: `realtime.test.ts` (13; a fake Golemio on a local port checks the path, the query and
  the header, and that the key is in no URL or output), a browser test with live data put into
  the API's answer. 216 unit, 31 browser tests.

Verified:
- Mutations, 18 of 18 caught (3 first missed: is_available ignored, a cancelled late trip kept,
  order by timetable time; tests added).
- With the user's key (in a gitignored .env, never read or printed; launch config
  transit-raptor-live), Sunday 15 Nov 20:15-20:16:
  - Anděl: our board against Golemio's raw answer for the same platforms and minute, from a
    separate script: all 18 departures in 8 minutes carry the same delay to the second
    (-26 to +124 s), so the matching by trip and stop is right, and Golemio takes `ids`
    repeated for several platforms.
  - Against IDOS's departures for Anděl 25 s apart, some delays differ (tram 4 Radlická: IDOS
    "bez zpoždění", Golemio +124 s; tram 20 Dědina: IDOS 1 min, Golemio 14 s): IDOS has its
    own source and rounding, so it isn't the reference for live data.
  - Florenc: a late tram 12 (20:19, +4 min) sorted by its expected time; "+1 min" red, "on
    time" grey; CLI `departures --stop Anděl` prints "(live)" and the delays.
  - The page's lead and footer still said "not live positions": now they name Golemio.

## 2026-11-15 (interactive): from a journey's stops to their departures

Why: next step 2, picked by the user. The journey planner and the departures board were two
separate pages; at a stop of a journey the natural next question is "what else leaves here then".

Done:
- The board takes `?stop=&date=&time=`: the board for that moment, counted from it, not
  refreshed, with "Timetable for 16 Nov 2026 at 08:12 · Show departures from now".
- In a journey, the stop where each ride starts links to its board at the ride's departure
  (`a.stop-link`, dotted until pointed at). Enter on the link follows it (the journey's own
  Enter handler now only reacts to the journey itself).
- The dots on the map (each leg's start, the end) open a popup: time, stop, "Departures from
  here". Leaflet's popups are white in both themes, so their text has fixed dark colours.
- Times past midnight ("00:30 (+1)") link to the next day's board.
- Tests: `e2e/stop-links.e2e.ts` (5). 204 unit, 30 browser tests.

Verified:
- Mutations, 10 of 10 caught (no Enter guard, no day added after midnight, no popup, no link,
  no search date, the planned board counting from now, refreshing, not refreshing from now,
  "Show departures from now" keeping the moment, the URL's moment ignored).
- Real feed: Anděl -> Letňany, 16 Nov 08:00: "Florenc" links to the board at 08:12, which lists
  metro C to Letňany at 08:12 (the journey's train) with the other departures; the map popup
  at Florenc reads "08:07 Florenc / Departures from here", dark on white in dark mode.

## 2026-11-15 (interactive): a departures board

Why: picked by the user ("Live departures board"). The planner answered "how do I get to X";
nothing showed what leaves a stop next, the most common question at a stop.

Acceptance criteria:
- The next departures from every platform of a stop: time, minutes to go, line in its colour,
  direction, platform. A trip ending at the stop, or only letting people off, isn't listed.
- The board stays current without reloading: it refreshes itself and counts down.
- The same in the API and the CLI.
- "Live" here means a board that keeps itself up to date from the timetable; delays need PID's
  separate real-time API (with a key), not done.

Done:
- `Planner.departures()`: for each platform of the stop, its patterns and position
  (`timetable.stopPatterns`), the first trip by binary search (`earliestTrip`, now exported),
  then trips in order until the window (default 120 min) or the limit (default 20, at most
  100) per pattern; merged by time (then line). After midnight: yesterday's trips shifted as in
  journeys, today's shown "00:10 (+1)". `access` from vehicle and stop.
- `GET /api/departures`, the page `/departures` (`web/departures.html`, `departures.js`), nav
  links between the two pages, `transit-raptor departures --stop NAME [--limit] [--window]`.
- The page refreshes every 30 s after the previous answer (not while the tab is hidden; at once
  when it comes back), recounts "in N min" every 15 s on the device's clock, and drops what has
  left; a failed refresh keeps the board and tries again.
- Tests: `departures.test.ts` (12: order, trips ending there, pickup_type 1, drive-past, window,
  limit, midnight both ways, minutes as a clock shows them, access by stop, API, page, CLI);
  `e2e/departures.e2e.ts` (7, with page.clock). 204 unit tests, 25 browser tests (3 runs of the
  board tests twice each, no flakes).

Verified:
- Mutations: 15 of 16 caught. Not caught: the tie-break by line within a minute (the test feed's
  order is already the same).
- Real feed in the browser (Sunday 15 Nov, 13:37, Anděl): the board against IDOS's departures
  for the same stop and time, 13:37-13:42: the same 14 departures (metro B both ways, trams 10,
  12, 7, 9, buses 191 and 167), same directions and platforms; only the order within a minute
  differs. IDOS adds live delays.

## 2026-11-15 (interactive): island platforms at Hlavní nádraží and Černý Most? No

Why: next step 1, picked by the user. The station graph joins tracks 1 and 2 of Hlavní nádraží
(C) and Černý Most (B) only outside their entrances, so a change between them was marked "out
via the street". Wrong if the tracks share an island platform the feed doesn't join.

Found:
- Both have side platforms. Hlavní nádraží: e15.cz on the station's 50 years ("boční
  nástupiště", unusual in Prague, from the underground-tram plans with doors on the right).
  Černý Most: a surface station with side platforms, the only one of that type on line B
  (waymarking.com; a user page, but it matches the feed). Rajská zahrada and Vyšehrad were
  not checked.
- So no walkway is missing. But at Hlavní nádraží the "entrances" are pairs of fare-gate lines
  10 m apart (E1: U142S1E111 for track 1, U142S1E112 for track 2; E2, E3 likewise) at level
  "Vrchlického sady", opening into a shared vestibule the feed leaves out. The change goes
  through that vestibule, not the street.

Done: the label says what the graph knows, for every station: "change platforms at X, out
one entrance and in another" (was "out via the street"), on the page and in the CLI. The API
field stays `street`. Journeys are unchanged (text only), so compare-journeys wasn't needed.

## 2026-11-15 (interactive): a journey regression check on the real feed

Why: picked by the user. The chained-walk bug (PR #25) was in 2.3 % of PID journeys and only
showed up in a one-off script comparing two builds. That comparison should be at hand for
every change to the algorithm.

Acceptance criteria:
- One command compares this tree with another version (a git ref) on the same queries over
  the real feed, and reports identical / different journeys with examples.
- Journeys that can't be right fail it, whatever the base does.
- Deterministic (seeded) and fast enough to run before every algorithm change.

Done:
- `src/compare.ts`: `sampleQueries` (seeded LCG, names sorted first so their order doesn't
  matter, 06:00-21:59), `journeyKey` (stop and trip ids, not indices), `journeyProblems`
  (two walks in a row, a leg arriving before it leaves or leaving before the previous one
  arrives, legs that don't meet, leaving before the query time, changes != rides - 1),
  `compareJourneys` (every journey of both sides, skips names one side can't resolve),
  `formatReport`.
- `scripts/compare-journeys.mjs`, `npm run compare-journeys`: builds the base from git
  (`git ls-tree` + `git show` of src/ and the tsconfigs into `.compare/<commit>/`, inside the
  repository so TypeScript finds node_modules; reused next time), each side opens the feed
  with its own cache folder. Exit 1 on problems (or any difference with --fail-on-diff), 2 on
  bad arguments or a base that doesn't exist or build.
- Tests: `compare.test.ts` (12), including the same build compared with itself on the test
  feed. 192 unit tests.

Verified:
- Mutations in compare.ts, 12, each caught (one first missed: a name only the base knows;
  a test was added).
- PID, 16 Nov: main vs this tree 2,000 identical (43 s), step-free 1,000 identical (13 s).
  Against 133ab29 (before the walk fix): 31 of 1,000 differ, exit 1 with --fail-on-diff.
  With the old raptor.ts put back in the tree: 32 journeys with two walks in a row, exit 1.
  `--count 0` and `--base no-such-branch` exit 2.

## 2026-11-14 (interactive): no more walks in a row (RAPTOR walk step)

Why: found while comparing journeys for the entrance walks (PR #24): a journey with two walks
in a row, although RAPTOR here allows one walk between two vehicles.

The bug: step 3 of a round walked from each stop a vehicle reached, reading the stop's arrival
label at the time. A walk from another stop of the same round could have made that label
earlier first, so the next walk started from a walk (a chain), or, in the other order, a walk
started from the vehicle's time and then the label it came from was overwritten by a walk, so
the journey was rebuilt through two walks with times that don't add up (160 -> 300 for a
100 s walk).

How common on PID (main vs this fix, 2,000 seeded random queries, 16 Nov): 45 journeys
differ (2.3 %). The old ones had 2 to 6 walks in a row (Ctiněves -> Škola Radlice: six). With
the fix 19 arrive later (they relied on the chain), 21 arrive at the same time by another way,
and 5 have more changes but arrive earlier (the comparison takes the journey with the fewest
vehicles; the one with fewer was only possible with a chain).

Fix: `Labels.rideArrival`, the time the round's vehicle got to a stop, set with the ride
label and kept when a walk improves the stop. Walks start from `rideArrival`; rebuilding a
journey, the stop a walk started from is taken as reached by that vehicle. A walk still makes
a stop earlier for the next round's vehicles.

Tests: `walk-step.test.ts` (8): a four-stop network, in both scan orders (the bug showed
differently in each), plan and profile. Before the fix 6 of them fail. 180 unit tests.
Mutations, each caught: walking from the arrival label, not setting `rideArrival`, rebuilding
without taking the vehicle, the walk's departure from the label.
## 2026-11-14 (interactive): street walks between entrances in the normal graph

Why: next step 1, picked by the user. Since PR #5 the step-free station graph walks along the
street between a station's entrances (Muzeum A <-> C); the normal graph didn't, pending a
comparison of the changes it would shorten.

What it changes on PID (normal graph, 16 Nov, old build vs new, every station change):
- 39 changes. 8 are between tracks 1 and 2 of one metro line (turning back): Černý Most
  164 -> 105 s, Vyšehrad 128 -> 105 s, Rajská zahrada 89 -> 86 s, and Hlavní nádraží, which
  had no change between its tracks at all (the feed doesn't join them inside), now 158 s.
- 31 are platform -> street stop (and back) that now leave by one entrance and walk past
  another to a stop out of the nearest one's walking range: Flora <-> Orionka (12, -13 s),
  Muzeum <-> Italská B (-91 s) and I. P. Pavlova C (-5 s), Florenc <-> Pernerova / Bílá labuť,
  Pankrác <-> Zelená liška B (-64 / -43 s), Želivského, Hlavní nádraží <-> Jindřišská B (new).
- Not the "~40 side-platform changes" the old note expected: the side-platform stations are
  the 8 turning-back changes, which journeys hardly use.

Checked:
- IDOS (Muzeum -> Italská, 16 Nov 08:00) takes tram 11/13, one stop, so it says nothing about
  the walk. Instead the street parts were checked against OSRM's foot routing on
  OpenStreetMap: Muzeum E6 -> Italská B 530 m (our path: 208 m to E7 + 356 m); E7 -> Italská B
  329 m (ours 356 m); Pankrác E3 -> Zelená liška B 354 m. Ours is a little longer: fine.
- Journeys: 2,000 seeded random queries (stop names, 6-22 h), old vs new build: 1,999
  identical, 1 changed with the same arrival. Again after PR #25 (main with the walk fix vs
  this branch merged with it): all 2,000 identical.
- That one changed journey showed a bug that was already there: two walks in a row. Fixed
  separately (PR #25, above).

Done:
- `stations.ts`: street walks between entrances in both graphs; entrances marked not
  step-free only left out of the step-free one. `street` marks computed for both.
- `timetable.ts`: the normal timetable keeps the mark too.
- Tests: 1 (a copy of the test feed without Gamma's escalators and stairs: the normal change
  goes out via the north exit, shorter than the step-free one). 173 unit tests, 18 browser.
- Mutations, each caught: street walks for step-free only, the north exit left out of the
  normal graph (first missed; the test now removes the stairs too), the normal timetable not
  keeping the mark.

## 2026-11-14 (interactive): a notice for journeys outside the timetable

Why: next step 3, picked by the user. After feed_end_date (22 Nov) PID's feed still has its
train services (published for the whole year), so a search on 25 Nov finds a train journey and
shows it like any other, while trams, buses and metro are simply missing from it.

Acceptance criteria:
- Journeys on a date before or after the dates the timetable covers come with a notice that
  only some lines are included and a better journey may be missing; none inside, including
  its first and last day.
- The page and the CLI both say it.

Done:
- Page: `<p id="notice">` under the status, hidden on every new search, filled from the dates
  in the answer's `feed` ("25 Nov 2026 is after the timetable's last date, 22 Nov 2026: only
  lines whose timetables reach that day are included, so a better journey may be missing.").
- CLI: `format.coverageNote(compiled, date)` (uses `coveredDates`), printed on stderr by `plan`,
  also when nothing is found.
- Tests: 4 unit tests (`feed-info.test.ts`; the CLI on a copy of the test feed whose
  feed_info.txt ends on 30 Nov while the holiday bus is added on 2 Dec), 2 browser tests
  (the notice, gone on the timetable's last day; none inside). 172 unit tests, 18 browser tests.

Verified:
- Mutations, each caught: the notice not hidden on a new search, never shown, shown on the last
  day (page; first missed, the test now searches on the last day), the CLI's last-day and
  first-day bounds, the CLI not printing it.
- Real feed: 25 Nov has 2,901 trips (16 Nov: 52,265). `plan` Praha-Smíchov -> Praha-Libeň on
  25 Nov: R26 + R41 with the note; the page shows the journey with the notice in red; on
  16 Nov no notice.

## 2026-11-14 (interactive): the step-free change at Muzeum A <-> C

Why: next step 1, picked by the user. A step-free change at Muzeum took 8 minutes here and
"about 3" in IDOS's barrier-free search; the note said to look for a missing pathway (or a lift
inside the station) before shortening anything.

What the feed says (pathways.txt, stops U400*): A is at level -5, C at -3. Inside, they are
joined only by the transfer corridor's escalators (U400N15/N17 -> N19 -> N20). The only lifts
are E7 (A platform -> Vinohradská, 120 s) and E6 (C platform -> the park by Washingtonova,
80 s). No pathway is missing.

What DPP says (dpp.cz, "Bezbariérové cestování", Muzeum A/C): the line A lifts don't give
access to line C, nor the line C lift to line A; changing step-free is only possible over the
surface ("pouze povrchovou cestou").

Our 8 minutes, from the station graph (U400K01B3 -> C): 26 s along the A platform to the lift,
120 s lift, 174 s street (160 m straight x 1.3 detour at 1.2 m/s = 208 m), 80 s lift, 16-46 s
along C, then the 45 s buffer: 461-477 s. OSRM's foot routing on OpenStreetMap between the
two lift entrances: 201 m, 161 s. So the 8 minutes are right, and IDOS's 3 minutes can't be
done (the two lifts alone are 200 s). Nothing was shortened.

Done instead: say it. A step-free change between two platforms that has to go out to the street
(no way inside as quick) is marked:
- `stations.ts`: `StationTransfer.street`, from a second Dijkstra on the step-free graph without
  the street walks.
- `timetable.ts`: `Footpath.street`, `viaStreet(tt, from, to)`; a transfers.txt time for the
  pair removes the mark (its way is unknown).
- API: walk legs have `street`; the page and the CLI say "change platforms at Muzeum, out via
  the street".
- Tests: 4 unit tests (Gamma in the test feed is built like Muzeum; a copy with a lift inside,
  and one with a transfers.txt entry), the API and the CLI, and a browser test. 168 unit tests,
  16 browser tests.

Verified:
- Mutations, each caught: every step-free platform change marked, none marked, the mark kept
  under a transfers.txt time, not passed on to footpaths, the API using the step-free timetable
  for a normal search, the plan answer using the normal timetable, the CLI and the page not
  showing it.
- Real feed: `plan --step-free` Můstek -> I. P. Pavlova 16 Nov 08:00: "08:02-08:10 walk 8 min:
  change platforms at Muzeum, out via the street"; the page shows the same.
- On PID, 14 changes are marked: Muzeum (8), and 1 <-> 2 at Hlavní nádraží (C), Rajská zahrada
  and Černý Most (B), where the feed gives each track its own lift and no way between the two
  tracks. Rajská zahrada has side platforms; whether Hlavní nádraží's and Černý Most's are
  islands the feed leaves out was not checked. Those changes only turn back the way one came.

## 2026-11-14 (interactive): which timetable is in use, on the page

Why: next step 4, picked by the user. Since the server swaps in new feeds by itself, nothing
showed which timetable a page was planning on, or that it had run out.

Acceptance criteria:
- The page shows the dates the timetable covers and when the server loaded it, and follows a
  reload without the page being reloaded.
- A timetable whose last date has passed is pointed out; a search on a date outside it says
  why there is nothing.
- The dates are the ones the publisher gives, not a range that only some lines reach.

Done:
- `gtfs.ts`: `feed_info.txt` read into `CompiledFeed.published` (feed_start_date and
  feed_end_date, each optional) and added to the files the cache fingerprint covers; cache
  `FORMAT` 2 (an old cache is ignored once and rewritten). `serviceRange(calendar)`: first and
  last date with service, each end moved in to a day something runs. `coveredDates()`:
  feed_info's dates, the calendar's for the missing ones.
- `service.ts`: `FeedInfo {firstDate, lastDate, loadedAt}`, one per opened feed (so its time
  is when that feed was loaded); `Planner.feed()`, and `feed` in every plan answer.
  `GET /api/feed`.
- Page: the footer shows "valid 9 Nov 2026 to 22 Nov 2026 (loaded 14 Nov, 18:30)", or "ended
  on ..." / "starts on ..." in red; it is updated from every plan answer. No journeys on a date
  outside the timetable: "No journeys on 25 Nov 2026: the timetable covers ...".
- Tests: `feed-info.test.ts` (14), 3 browser tests (the footer, after the last date, a reload
  seen through a changed plan answer). 164 unit tests, 15 browser tests.

Found on the real feed: the first version took the dates from the calendar alone and showed
"valid 13 Dec 2025 to 12 Dec 2026". PID's train services (`*_TR*`) run all year in
calendar.txt; buses, trams and metro only to feed_end_date (22 Nov). Hence feed_info first.

Verified:
- Mutations, each caught: the page not taking `feed` from plan answers, no "ended" branch, the
  range's end not moved in to a day with service, a new load time for every date.
  Not caught (and equivalent outside a reload's last moment): taking the info from the planner
  instead of the loaded date.
- Real feed (`transit-raptor-reload-demo`): the old format-1 cache was ignored and rewritten;
  footer "valid 9 Nov 2026 to 22 Nov 2026"; 25 Nov gave the out-of-range message; after touch data/pid/levels.txt the server reloaded (3.0 s) and the next search, without reloading the page, changed the footer from loaded 18:30 to 18:32.

## 2026-11-14 (interactive): a new feed without a restart

Why: next step 1. PID publishes a new feed every day; a `serve` left running kept planning on
the old one until someone restarted it.

Acceptance criteria:
- `serve` notices new feed files (size or modification time) and switches to them.
- Never reads a download in progress; never answers from a half-loaded feed; no request fails
  or waits during the switch.
- A broken download leaves the old feed in place, logged once, retried when the files change.

Done:
- `Planner.checkForNewFeed()` -> unchanged | waiting | reloaded | failed | busy. A changed
  fingerprint must be seen twice in a row (settled); the new feed is opened (cache or CSV),
  checked against the fingerprint again, today's timetable built on it, and only then swapped
  in (dates of the old feed dropped). The fingerprint is taken before the first read, so a
  change during it is noticed.
- `serve --reload MIN` (default 5, 0 = off, at most 1440): an unref'd interval.
- `scripts/fetch-pid.mjs`: extracts into `data/pid.new`, then swaps the folder (moving the cache
  folder over), instead of deleting `data/pid` first.
- Tests: `reload.test.ts` (7). 150 in total.

Verified:
- Mutations, each caught: no settle wait (4 tests fail), retrying a failed feed every time,
  keeping the old feed's dates, no busy guard.
- Real feed: `serve --reload 1` (launch config `transit-raptor-reload-demo`, port 8096); after
  `touch data/pid/levels.txt`, the log showed the change, then a reload one check later (3.1 s,
  cache rewritten). 70 API requests during the 2.5 minutes: all 200, none over 1 s.
- Not verified: a real overnight download (fetch-pid's new swap was not run; it would replace
  the 291 MB feed in use).

## 2026-11-14 (interactive): stops passed on a ride

Why: next step 1. Since rides follow their shapes, the line no longer bends through the stops
on the way, so the map didn't show where the vehicle stops (IDOS lists them under each ride).

Acceptance criteria:
- The API lists the stops between getting on and off, with arrival times, without the ends
  and without stops the vehicle only drives past (pickup_type and drop_off_type both 1).
- The map shows them as small dots in the line's colour with "time name" tooltips; the list
  shows "N stops in between", opening to the stops and times.
- Opening that list with the keyboard doesn't select another journey.

Done:
- `service.ts`: `LegJson.passed: PassedStop[]` (StopJson + arrival).
- `web/app.js`: dots as `circleMarker`s with class `passed-stop`, drawn before the end dots;
  `passedList` (`<details>`), whose keydown doesn't reach the journey's Enter/Space handler.
  `web/style.css`: the list in the leg's text column.
- Tests: `passed-stops.test.ts` (4, one on a copy of the feed with a drive-past stop) and one
  browser test; 143 unit tests, 12 browser tests.

Verified:
- Mutations, each caught: drive-past stops kept (unit), no list, no dots, tooltip without the
  time, no stopPropagation on the list (browser).
- Real feed in the Browser pane: tram 22 Národní divadlo -> Pražský hrad has five dots along
  the line and "5 stops in between" (Újezd 08:05, Tyršův dům 08:07, Malostranské náměstí
  08:08, Malostranská 08:12, ...); at 375 px, metro B Anděl -> Můstek shows Karlovo náměstí and
  Národní třída as dots and in the list, with no horizontal scroll.

## 2026-11-14 (interactive): browser tests for the page (Playwright)

Why: next step 1. The page had only been checked by hand (twice), and that check found a bug.

Acceptance criteria:
- The page's main paths run in a real browser in CI: search from the URL and the form, stop
  suggestions, picking a journey (click, keyboard, touch), the map, errors, step-free, colours,
  phone width, dark mode.
- No outside network: the tests must not depend on cdnjs or load OpenStreetMap tiles.
- Console errors and exceptions fail a test.

Done:
- `@playwright/test` 1.64.1 (exact; 1.65.1 was a day old) and `leaflet` 1.9.4 (exact) as dev
  dependencies. `playwright.config.ts` starts the built server on the test feed (port 8097,
  `--no-cache`); `PLAYWRIGHT_CHANNEL` uses an installed browser instead of downloading one.
- `e2e/fixtures.ts`: routes cdnjs Leaflet to node_modules (identical bytes, checked with cmp
  against cdnjs; the page's SRI hashes check it on every run), tiles to a blank PNG, everything
  else outside fails the test; console errors fail it, except the 400 the API answers for a
  bad stop (the page shows that answer).
- `e2e/page.e2e.ts`: 11 tests. `npm run test:e2e`. CI job `e2e` (Node 24, Chromium; report and
  traces uploaded on failure via actions/upload-artifact pinned to v7.0.2).
- Bug found by the tests: the suggestion buttons stayed on screen after picking a name, because
  `.suggestions { display: flex }` beat the `hidden` attribute. Fixed with `.suggestions[hidden]`.

Verified (local, Edge via PLAYWRIGHT_CHANNEL=msedge):
- 11 passed; `npm test` 139 passed; typecheck clean; workflow-guard on ci.yml: 0 findings.
- Mutations in web/app.js, each caught: no URL update (2 tests fail), step-free not sent (2),
  walks not dashed (1), the second journey selected first (4); the CSS fix reverted (1).
- Not caught: removing `map.invalidateSize()` (see the README's limitations).

## 2026-11-14 (interactive): browser check of step-free and shaped lines; duration fix

Why: next steps 1 and 2, open since 10 and 11 Nov (the preview was declined in unattended runs).

Checked in the Browser pane (`transit-raptor-web`, PID feed of 9 Nov, Monday 16 Nov 08:00):
- Shaped lines: bus 191 Anděl -> Letiště follows the streets; metro B to Zličín follows its
  line; tram 22 Národní divadlo -> Pražský hrad goes over the Legion bridge, Újezd,
  Malostranské náměstí and up the Chotkova bends, cut at both stops. At 375 px the page has no
  horizontal scroll and the map below the list shows the whole journey.
- The step-free checkbox: has a label, adds `stepFree=1` to the URL, and the page says
  "2 step-free journeys".
- Against IDOS's barrier-free search ("Pouze bezbariérová spojení"; in a results URL it is
  `lowd=1`, found in IDOS's app script; the redirect drops it from the address but the results
  change, so it applies):
  - Hlavní nádraží -> Palmovka: tram 15 08:02-08:04, tram 24 08:06-08:17 in both. IDOS also
    lists metro C to Vltavská + tram 12 (arr. 08:24); transit-raptor drops it as dominated
    (same changes, later). Both avoid changing at Florenc: its line C platforms
    (U689Z121P/122P) have wheelchair_boarding 2 in the feed.
  - Můstek -> I. P. Pavlova (Muzeum A -> C): IDOS metro A 08:01, change "about 3 min", metro C
    08:08-08:10; transit-raptor the same metro A but an 8-minute change (lift up from A,
    along the street, lift down to C, as the feed's pathways allow) and metro C 08:10-08:12.
    Cautious by one train; left as it is, since a change that is too short is the worse error.
  - Normal mode, same trip: metro A 08:01, change ~2-3 min, metro C 08:06-08:08 in both.

Bug found and fixed: durations were rounded from seconds while clock times are truncated, so
metro A 08:01:50 -> metro C 08:12:10 read "08:01 -> 08:12, 10 min". `time.minutesBetween`
counts minutes as the clock shows them; used by the API (journeys, walks) and the CLI.
Tests: 139 (2 new); reverting either use makes a test fail. Checked on the page after the fix:
"08:01 -> 08:12, 11 min".

## 2026-11-14 (scheduled run): Milestone 7, a compiled feed and a binary cache

Why: next step 3. Every start parsed ~300 MB of CSV (2.9 s for a server, 3.3 s for one CLI
query), and every new date in the server read stop_times.txt again (1.9 s). Production planners
split this the same way: OpenTripPlanner builds its graph once, saves it (`--build --save` ->
graph.obj, with a serialization version in the header) and loads that at startup (`--load`)
(https://opentripplanner.readthedocs.io/en/latest/Basic-Tutorial/). Here the "graph" is mostly
typed arrays, which can be written to disk and read back with no parsing at all.

Acceptance criteria:
- Read the CSV files once into a date-independent compiled feed; cut any date out of it, with
  results identical to the old per-date loader (checked on the real feed, not only the fixture).
- Save it with the shapes in one binary file; later starts read that file.
- The cache rebuilds itself when a feed file changes (size or modification time), and a cache
  from another format version, another feed, damaged or cut off is ignored and rewritten.
- A cache that can't be written never stops planning.
- CLI: `--cache DIR`, `--no-cache`; default `<feed>/.transit-raptor-cache/` (gitignored).

Done:
- `gtfs.ts`: `compileFeed` (all trips; stop times into typed columns with a counting sort by
  trip, sequence sort only where needed, times filled in), `feedForDate` (trips of the day are
  `subarray` views into the shared columns; only previous-day trips get shifted copies),
  `readCalendar` / `servicesOn`; `loadFeed` and `activeServices` keep their signatures. A
  broken trip (unknown stop, first stop without a time) still only fails the dates it runs on.
- `shapes.ts`: `Shapes` is built from `ShapeColumns` (ids, start offsets, lat, lon, dist), which
  is what the cache stores; `Shapes.fromColumns` checks the columns fit together.
- `cache.ts` (new): `encode` / `decode` (magic, format, header JSON, CRC-32 via `zlib.crc32`,
  arrays at 8-byte offsets, views when aligned and copies otherwise), `fingerprint`, `cacheFile`
  (one file per feed path), `openFeed` (cache or CSV, writes via a temp file + rename).
- `service.ts`: `Planner` opens the feed once (5th constructor argument `cacheDir`) and cuts
  dates from it; `cli.ts`: `--cache`, `--no-cache`; `plan`/`stops` skip shapes without a cache.
- Tests: `cache.test.ts` (16); `cli.test.ts` runs without a cache unless a test asks. 137 in
  total. Version 0.7.0.

Decisions:
- Cache the *compiled feed*, not a day's timetable: one file serves every date, and building a
  timetable from a day (0.2 s) is cheap. Caching timetables too would save 0.2 s for 2x the disk.
- Size + mtime fingerprint, not a hash of the CSV files: hashing 300 MB would cost about as much
  as the parsing it saves. The documented gap: an edit in place within the same millisecond and
  to the same size isn't noticed.
- A hand-written format instead of `v8.serialize`: V8's format may change between Node versions
  and copies every typed array; this one maps them straight from the read buffer.

Verified (Node 26, PID feed of 9 Nov):
- `npm run typecheck` clean; `npm test`: 137 passed; `npm run build` ok.
- Old loader (main, built in a worktree) vs new, CSV and cache path, deep-compared on 14, 16,
  17 (holiday) and 22 Nov: identical (28-52 k trips each); shapes columns identical (7,572).
- Timings: server first date 2,838 ms (old) -> 356 ms (cache) / 2,874 ms (no cache); second
  date 1,884 -> ~210 ms; RSS with two dates 759 MB -> ~380 MB; CLI query 3.3 s cold (writes
  the 79 MB cache) -> 0.64 s warm, output identical.
- Mutation checks, each fails at least one test: no checksum check, no mtime in the
  fingerprint, never copying unaligned arrays, fingerprint ignored.
- Not verified: the web page (nothing on it changed; the API tests run through the Planner).

## 2026-11-11 (scheduled run): Milestone 6, rides drawn along the street

Why: next step 2. The map drew every ride as straight lines between stops, so a tram along the
river cut across the blocks and a metro ride looked like a zigzag. `shapes.txt` has the real
line, and PID gives `shape_dist_traveled` for every stop and shape point. The GTFS reference
says this field is there so consumers know how much of a shape to draw for part of a trip
(https://gtfs.org/documentation/schedule/reference/#shapestxt); for feeds without it,
projecting stops onto the line is the usual fallback (gtfs-changes discussion,
https://groups.google.com/g/gtfs-changes/c/Dx5zj5trFjQ).

Acceptance criteria:
- A ride's `path` follows its shape from the boarding stop to the alighting stop, with both
  ends cut at the stops, not at the nearest shape point.
- Works with distances (binary search + interpolation) and without (projection, the second
  stop never placed before the first).
- A shape that doesn't fit its stops (cut end > 150 m away) is not used; the ride falls back
  to straight lines and the API says which one it got (`shape`).
- A broken shapes.txt costs the drawing, not the journeys (logged, straight lines).
- Memory stays reasonable: shapes are read once for all dates.

Done:
- `shapes.ts` (new): `Shapes.load` / `Shapes.of`, a `ShapeBuilder` into typed columns (counting
  sort by shape, sequence sort only where needed), `positionAtDistance`, `project`, `cut`.
- `gtfs.ts`: `Trip.shapeId`, `Trip.distances` (Float32Array, NaN where missing).
- `service.ts`: `Loaded.shapes`, loaded once per Planner in parallel with the first date;
  `LegJson.shape`; optional logger in the Planner constructor (the CLI passes stderr).
- `web/app.js`: start and end dots sit on the stops, not on the first point of the line.
- Test feed: `shapes.txt` (SH1 with distances and rows out of order, SH2 without, SH9 1.4 km
  away), `shape_id` in trips.txt, `shape_dist_traveled` in stop_times.txt.
- Tests: `shapes.test.ts` (15) + the server test now expects the shaped line; 121 in total.
  Version 0.6.0.

Decision: all shapes in memory instead of "only the shapes of the trips shown". Reading the
file is the cost (0.7 s of 1.1 s), so loading on demand would cost that per request or need an
index into the file; the whole set is only 43 MB as typed arrays. A first version with a JS
array per shape peaked ~250 MB higher while parsing; typed columns brought the peak down by
~70 MB resident.

Verified (Node 26):
- `npm run typecheck` clean; `npm test`: 121 passed.
- Mutation checks, each fails at least one test: projecting the second stop from the start of
  the line (1, after the loop test was made stricter: the first version survived), no 150 m
  check (3), no sorting by shape_pt_sequence (3).
- Real feed (11 Nov): 52,251 of 52,273 trips fit their shape end to end; every third hop
  checked: 30 of 345,780 don't. The misfits are real data problems (L3630's shape is 1.7 km
  long for a 22 km route; L2825's ends 266 m before Beroun, nemocnice). Cutting all trips:
  0.4 s. Anděl -> Letiště, Anděl -> Muzeum, Hlavní nádraží -> Florenc, Malostranská -> Pražský
  hrad, Smíchovské nádraží -> Praha-Radotín: every ride shaped (22-389 points), 13-123 ms.
- Not verified: the map in a browser (preview declined again in this unattended run).

## 2026-11-10 (scheduled run): Milestone 5, step-free journeys

Why: next step 1. A journey planner that sends a wheelchair user down an escalator is worse
than none, and PID's feed has what is needed: `wheelchair_boarding` on stops (1,156 platforms
yes, 5,347 no, the rest unknown, mostly street stops), `wheelchair_accessible` on every trip
(76,366 yes, 5,926 no) and 100 elevators in pathways.txt. Semantics from the GTFS reference
(https://gtfs.org/documentation/schedule/reference/): 0 on a platform or entrance means "as the
parent station".

Acceptance criteria:
- A step-free option in the CLI (`--step-free`), the API (`stepFree=1`) and the page (checkbox,
  kept in the URL).
- Leaves out vehicles marked as not accessible and getting on/off at stops marked as not
  accessible (inherited from the station when the platform says nothing).
- Changes inside stations without stairs, escalators or inaccessible entrances; where the
  station graph only connects two stops with stairs, the distance estimate must not offer a
  change either.
- The normal mode is unchanged (all station change times byte-identical to v0.4.0 on PID).
- Each ride says whether access is confirmed (yes / no / unknown).

Done:
- `gtfs.ts`: `Access` (0/1/2), `Stop.wheelchair` (with inheritance), `Trip.wheelchair`.
- `stations.ts`: `isStepFree`, `stationTransfers(..., stepFree)`; in step-free mode the graph also
  walks along the street between entrances of the same station (Muzeum A <-> C: the feed has a
  lift from each platform to the street and nothing inside; 8 min instead of 3).
- `timetable.ts`: `buildTimetable(feed, { walk, station, stepFree })` (was positional);
  `Timetable.stepFree`; trips filtered, boarding masked, estimates dropped where only stairs connect.
- `service.ts`: `Loaded.stepFreeTimetable()` built once per date on first use; `PlanRequest.stepFree`;
  `access` per ride; `combinedAccess`. `server.ts`: `stepFree=1`. `cli.ts`: `--step-free`.
- `web/`: checkbox, "step-free access not confirmed" on unknown rides in a step-free search.
- Test feed: accessibility columns, three lifts at Gamma (one to an exit marked not step-free),
  trip L12b. Tests: `step-free.test.ts` (14) + 1 server test; 106 in total. Version 0.5.0.

Decision: walking between entrances along the street is only used in step-free mode. In the
normal graph it would shorten about 40 changes (side-platform stations, e.g. U897 164 s -> 107 s),
which were never compared with IDOS; that comparison belongs in its own change.

Verified (Node 26):
- `npm run typecheck` clean; `npm test`: 106 passed.
- Mutation checks, each fails at least one test: no inaccessible-node rule (it survived at first:
  nothing checked platform -> street, so a test was added), no street links (2), escalators
  allowed (4), no trip filter (2), no stop mask (2), no inheritance (2), keeping the distance
  estimate (1), walking to inaccessible stops (1), no cache of the step-free timetable (1),
  access always "yes" (1).
- Real feed (10 Nov, 08:00): normal station changes identical to v0.4.0 (2,922); step-free 2,114.
  Anděl -> Muzeum: same metro, Můstek change 4 min (lifts) instead of 3. Hlavní nádraží ->
  Křižíkova: normally metro C + B via Florenc; step-free goes by tram 15 + 24, because Florenc's
  line C platforms are marked as not step-free. Anděl -> Letiště: bus 191, and metro B + bus 100
  via Zličín. The API through a real server: step-free timetable built in ~0.4 s, then ~66 ms.
- Not verified: the page in a browser (the preview was declined in this unattended run), and
  a comparison with IDOS's barrier-free search.

## 2026-11-09 (interactive): Milestone 4, a web page with a map

Why: the owner picked it from the next steps. Until now the project was a command-line tool;
a page where one types two stops and sees the journey on a map shows what it does in seconds,
and running the planner as a server means the timetable is loaded once instead of per query.

Acceptance criteria:
- `transit-raptor serve` with a JSON API (plan, stop suggestions) and a page with a map.
- The timetable of a date is loaded once and kept; memory stays bounded.
- Clear 400s for bad input (with stop names to pick from), 404/405/503 where they belong.
- Safe by default: localhost only, a fixed list of files, a CSP, no HTML built from data.
- Works at phone width; checked in a real browser on the real feed.

Done:
- `service.ts`: `Planner` (load-once cache of the two most recently used dates, `stops`,
  `plan`), `RequestError` with suggestions, `journeyJson` (names, times, line colours, and
  the coordinates of every stop passed, taken from the trip).
- `server.ts`: `createAppServer` on node:http; `/api/plan`, `/api/stops`, `/`, `/app.js`,
  `/style.css`; CSP, `nosniff`, `no-referrer`; `cli.ts`: `serve --gtfs --port --host`, which
  loads today's timetable before listening.
- `gtfs.ts`: route_color / route_text_color, normalized to six hex digits or "".
- `web/`: index.html, style.css (light and dark, a phone layout), app.js (suggestions as you
  type, journeys list with line badges, Leaflet map, search in the URL, keyboard selection).
- Tests: `server.test.ts` (22) through a real server on a free port. 91 in total. Version 0.4.0.

Verified (Node 26):
- `npm run typecheck` clean; `npm test`: 91 passed.
- Mutation checks: no CSP header (1 test fails), colours not validated (1), only the ends of a
  ride drawn (1), cache without a limit (1).
- In the browser, on the real PID feed (launch config `transit-raptor-web`, port 8095):
  Anděl -> Letiště shows the same three journeys as the CLI and IDOS, metro B yellow, A green,
  trolleybus 59 purple on the map; "nadrazi" gives the list of stations, and a click on one
  searches again. 2.1 s for a new date (loading), 50-190 ms after that. No console errors
  except the expected 400 of that ambiguous-stop test.
- Two bugs found in the browser and fixed: at phone width the panel was squeezed into a small
  scrolling box with the button and the journeys hidden (the desktop layout pins the height to
  the window; on a phone the page now scrolls as a whole); and the map could keep an old size
  after the layout changed, so `fitBounds` cut the route off (`invalidateSize()` before
  drawing). The cut-off route seen with an emulated 1280 px window was the emulation scaling
  the page, not the page: at the pane's own size the route fits.

## 2026-11-09 (interactive): Milestone 3, rRAPTOR (journeys over a time window)

Why: next step 1, picked by the owner. Plain RAPTOR leaves as early as possible from the given
time; IDOS suggests the *latest* departure that still arrives as early. Two of the six journeys
compared with IDOS differed only in that (Zličín: 7 min earlier; Křižíkova: 2 min).

Acceptance criteria:
- A profile over a window: no journey in it leaves earlier, arrives later and changes more often
  than another one.
- `plan` keeps its output (the best per number of transfers) but leaves as late as possible.
- A direct journey must not be hidden by a later departure with more changes that arrives first.
- CLI: `--window` (default 60 min) and `--list`; same arrivals as before for every old test.

Done:
- `raptor.ts` rewritten around `Search`: labels per round kept across runs; each run carries the
  previous round's arrivals forward, scans, walks, and returns the journeys it improved.
  `departureTimes` (departures from the origin and stops one can walk to, latest first, plus the
  start time), `profile` (Pareto over departure, arrival, transfers; journeys after the window
  only when there is nothing inside), `plan` (best per transfer count from the profile).
- Pruning now compares with labels of the same round only (needed for three criteria).
- CLI: `--window MIN`, `--list`; usage text explains both.
- Tests: `range.test.ts` (12); the test feed got a second line 9 trip (08:23) that reaches the
  same connection as the 08:20 one. 69 in total. Version 0.3.0.

Verified locally (Node 26):
- `npm run typecheck` clean; `npm test`: 69 passed, and the 57 earlier ones passed on the new
  core before any new test was added.
- Mutation checks: running departures earliest first fails 6 tests; pruning with the best
  arrival over all rounds (the trap from the paper) fails 5. Two mutations survived at first:
  one was a badly built mutation (it only looked at the last round, which a run often never
  reaches); the other showed dead code, a "latest departure" tie-break in `plan` that the
  profile already guarantees, so it was removed.
- Real feed: Křižíkova -> I. P. Pavlova now equals IDOS (tram 24 at 17:02); via Zličín the metro
  leaves at 08:05 instead of 08:00 (IDOS 08:07; the rest is the change estimate at Zličín, whose
  pathways don't reach the platform). A query over 60 min takes 45-190 ms; `--list` for Anděl ->
  Letiště at 08:00 gives 20 journeys.

## 2026-11-09 (interactive): Milestone 2, changes inside stations from pathways.txt

Why: next step 2, picked by the owner. Milestone 1's walking model (distance + 45 s per level)
couldn't match the official planner: IDOS needs >= 2:55 to change at Můstek but < 3:00 from the
Nádraží Veleslavín metro to the trolleybus, the opposite of what distance and depth predict.
PID's feed has the inside of 68 stations in pathways.txt.

Found while exploring the feed (before writing code): platforms (location_type 0) never appear
in pathways.txt. The graph joins *boarding areas* (location_type 4, five per metro platform,
parent = the platform), corridor nodes (3) and entrances (2). Walkways (807 of 1,532) have no
traversal_time and the feed has no `length` column; escalators and elevators have times;
stairs have stair_count. Escalators are mostly one way. A Python prototype (scratchpad, not in
the repo) checked the idea on Můstek, Muzeum, Veleslavín and Zličín before the TypeScript.

Acceptance criteria:
- Change times from the shortest path through the station graph, directed (escalators).
- Platform to platform, platform to street stop (via the best entrance) and back.
- Those times replace the distance estimate; stations without pathways keep it.
- The journeys checked against IDOS in milestone 1 match, including the Veleslavín one that was
  missing, and journeys not used for any tuning match as well.

Done:
- `gtfs.ts`: `Pathway` (mode, direction, traversal_time, stair_count), `Feed.pathways`.
- `stations.ts`: `MinHeap`, `dijkstra`, `pathwaySeconds` (traversal_time; else straight line at
  1.2 m/s, + 0.6 s per stair; elevators 60 s), `stationTransfers` (average over the boarding
  areas one gets off at, nearest one gets on at, + 45 s buffer; street stops within 300 m of an
  entrance). `geo.ts` holds `distanceMetres` so stations.ts and timetable.ts don't import each
  other.
- `timetable.ts`: station changes override the estimate; transfers.txt still has the last word.
- Tests: `stations.test.ts` (8) on a small station in the test feed; level tests moved to stops
  without pathways. 57 in total. Version 0.2.0.

The buffer: with the first version (60 s) everything matched IDOS except Veleslavín, missed by
5 s (metro arrives 08:20:00, trolleybus leaves 08:23:00; path 125 s + 60 s). Three changes
bound the buffer from both sides: Můstek (path 146 s, IDOS rejects 175 s: >= 29 s), Veleslavín
(125 s, IDOS allows 180 s: <= 55 s) and Muzeum (144 s, 225 s allowed: <= 81 s). Unlike
milestone 1's model, one value fits all three; 45 s is the middle. Then two journeys that took
no part in choosing it were compared: Křižíkova -> I. P. Pavlova (Florenc, tram -> metro C) and
Náměstí Míru -> Národní třída (Můstek A -> B). Both match IDOS to the minute.

Verified locally (Node 26):
- `npm run typecheck` clean; `npm test`: 57 passed.
- Mutation checks: not using the station graph (2 tests fail), minimum instead of average when
  getting off (3), every pathway two-way (2), stairs free (1).
- Real feed: 68 stations, 2,922 changes in 0.1 s; timetable 0.2 s in total; queries 2-15 ms;
  six journeys equal to IDOS (README table).

## 2026-11-09: Milestone 1, a RAPTOR journey planner on GTFS (MVP)

Why this project: the portfolio had a web app (lendloop, Java/Spring), a frontend app
(fitness-workout-log, React) and a developer tool (workflow-guard, Python), but nothing about
algorithms or processing real data at scale. The owner asked for either a companion to the two
apps or a completely different genre; this is the latter. Prague's PID publishes its whole
timetable as GTFS under CC BY 4.0 (https://pid.cz/o-systemu/opendata/, ~46 MB zipped, daily),
and RAPTOR (Delling, Pajor, Werneck, Transportation Science 2015) is a well-documented
algorithm that is achievable but not trivial.

Acceptance criteria:
- Load an unzipped GTFS feed for one date: calendar + calendar_dates, trips past midnight
  (from the previous day too), stop_times in any order, missing times, pickup/drop-off rules.
- RAPTOR with walking between nearby stops and transfers.txt, returning the Pareto set over
  arrival time and number of transfers.
- A CLI that takes stop names (without diacritics), date and time, and prints the journeys.
- Tests on a hand-made feed that covers each of those cases; CI.

Done:
- `csv.ts` (streaming RFC 4180 reader, BOM), `time.ts` (GTFS times past 24:00, dates,
  weekdays), `gtfs.ts` (`loadFeed`, `activeServices`), `timetable.ts` (patterns, overtaking
  split, spatial-grid footpaths, transfers.txt), `raptor.ts` (`plan`, journey reconstruction,
  "leave just in time" for a first walk), `stops.ts` (name index), `format.ts`, `cli.ts` +
  `bin.ts` (`plan`, `stops`), `scripts/fetch-pid.mjs`.
- Tests: 45 (Vitest) on `tests/fixtures/mini`.
- CI: Node 22 and 24 (typecheck, tests, build, the built CLI on the test feed) and
  workflow-guard on the workflow itself.

Verified locally (Node 26):
- `npm run typecheck`: clean (strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes).
- `npm test`: 45 passed. `npm run build` and the built CLI on the test feed: as in the README.
- Mutation checks: without splitting overtaking trips 6 tests fail; ignoring pickup_type 1;
  without previous-day trips 3; ignoring transfers.txt 2. Without target pruning all pass, as
  they should (it only makes the search faster).
- workflow-guard on `.github/workflows/ci.yml`: 0 findings.

Found on the way: four expected values in my first tests were wrong, not the code (a walking time
estimated by hand, the Monday-night case that really catches the morning express, Node's
`parseArgs` reading `-1` as an option). Each was checked against the data before changing the test.

### Same day: tried on the real PID feed

The owner approved downloading the feed (PID_GTFS.zip, 46.5 MB, 9 Nov 2026, valid 9-22 Nov).

Measured (Node 26, laptop): 1.69 M stop_times read, 52 k of 82 k trips kept for Tue 10 Nov;
load 1.3 s, timetable 0.1 s (6,576 patterns, 60,750 footpaths), 357 MB RSS / 108 MB heap,
queries 2-17 ms.

Real data showed three things the test feed couldn't:

1. **A useless Pareto journey.** Anděl -> Muzeum at 08:00 offered "direct" by night bus 907 at
   00:51 the next day, next to an 8-minute metro ride. Fixed with `withoutDetours`: drop journeys
   arriving more than max(30 min, the fastest travel time) after the fastest one.
2. **Changes that were too short.** Můstek metro B -> A came out as 1 minute: the platforms are
   86 m apart, but on different levels (-4 and -2) with escalators between them. PID's
   transfers.txt has nothing for Můstek (its 11,456 entries are type 1, guaranteed connections
   between trips; only 50 are minimum times). Fixed by reading `levels.txt` and adding 45 s per
   level of difference.
3. **Labels.** Platforms of metro stations have no platform_code, so a change read "walk:
   Můstek -> Můstek"; it now says "change platforms at Můstek".

Compared with IDOS (https://idos.cz/pid/spojeni/, opened by URL, 10 Nov 08:00):
- Anděl -> Muzeum: identical (B 08:00, Můstek 08:04, change ~3 min, A 08:09, Muzeum 08:10).
  Before fix 2 it suggested the 08:06:35 metro A, which IDOS considers impossible.
- Anděl -> Letiště: bus 191 identical; via Zličín + bus 100 the same arrival (08:44) but an
  earlier departure (no time-window search yet); IDOS's third option via Nádraží Veleslavín +
  trolleybus 59 (08:41) is missing, because the change there is estimated at 290 s (IDOS ~2 min).

Calibration attempt, reverted: a faster walk (1.3 m/s, x1.1) with 30 s per level capped at 60 s
fixed Veleslavín but made Můstek 2:10, which brought back the impossible 08:06:35 change. IDOS
needs >= 2:55 at Můstek and <= ~2:30 at Veleslavín, the opposite of what distance and depth
predict: it uses station-specific times. Too long only hides an option; too short suggests a
change that fails, so the cautious values stay. pathways.txt has the inside of stations (Můstek:
132 edges; escalators with traversal_time, stairs with stair_count, corridors without times but
with node coordinates); a shortest path through it is the real fix (next step 2).

Also fixed: `npm run fetch-pid` tried GNU tar first, which in Git Bash reads "C:" as a remote
host; it now tries unzip first and stays quiet about failed attempts unless all fail.

Tests: 49 (4 new: level penalty, the night-bus filter on the feed and as a unit, the change label).
Mutation checks: without the filter or without the level penalty, one test each fails.

## Next steps (in order)

1. Draw a fallback journey on the map when it is picked (now text and a search link only).
2. Try another feed with untimed stops (needs a download: ask first), now that they are
   interpolated.

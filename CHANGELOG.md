# Changelog

## 0.13.0 (2027-01-01)

How far one gets, a container that keeps its own timetable, and delays that stay current.

- A container: `docker run` starts the planner with Prague's timetable, or with any GTFS zip in `GTFS_URL`, and keeps it up to date.
  It needs 1 GB of memory.
- `serve --download URL` fetches the feed itself at the start and asks every hour for a newer one. A download that fails,
  or can't be read as a feed, leaves the one in use. `npm run fetch-pid` works the same way and downloads nothing when it has the latest.
- On Windows a download could fail with EPERM when its files, just read, were not closed yet. It now waits for that.
- The server stops on SIGTERM and SIGINT after finishing the answers under way. In a container it had to be killed before.
- Reach, a new page (`/reach`): everywhere one gets from a stop within 5 to 90 minutes, coloured on the map, by the
  usual time over an hour's departures, not that of a lucky minute. With a second stop it shows where two people can
  both be, and the best places to meet. A press on the map, or a stop's name, says how long it takes there. In the API:
  `/api/reach`. For Prague the times to all stops within 90 minutes, for 60 departures, take about 0.1 s.
- Reach the other way round: "Arrive by" shows from where one is at a place by a time ("where can I live and be at work by
  nine?"), and with a second place where two people who work apart could live. In the API: `/api/reach?to=`.
- Delays stay current while the page is open: it asks again about every 30 s while a ride shown is
  still to come, changes them in place and says how old they are. Before, they were as of the search until
  a journey should have left. In the API: `refreshAt`.
- A ride cancelled since the search is marked, with "Show other journeys" for the ones around it.
  Before, its journey went on looking as if it ran.
- That message is in view wherever one is: while it is about the selected journey and its place is scrolled away, as on a phone,
  it is at the bottom of the screen, with its button, until closed. A refresh no longer moves what one is reading.
- Reach says when to leave: "leave by 08:32" for a place pressed on the map and a stop asked about, with "Arrive by" and "by just
  that time". On the nights the clocks change it says which side of the change that is. In the API: `at`, the instant of `time`.
- The keyboard's focus stays on its control when a warning appears in a journey.
- Searches over a window do less work: 46% less time between busy stations of Prague (85 -> 46 ms on
  a loaded laptop), 20% between random stops. The journeys found are the same.
- Searches over a window do less again: they scan from the origin only what leaves at that moment, and
  follow only what can still reach the destination in time. Between busy stations of Prague
  an hour takes 7-13 ms instead of 79-94, between random stops 4.7 instead of 6.0. The journeys found are the same.
- Answers and the page's files are sent as Brotli or gzip: every journey of a day from Anděl to Letiště is 63 kB
  instead of 4.9 MB, an ordinary search 10 kB instead of 42. Opening the page again sends its files only if they have changed.

## 0.12.0 (2026-12-24)

The page keeps up with the clock, and a busy server keeps answering.

- "Your trips" on the page: the last five searched for and any pinned, one press from searching them
  again, leaving now. They are kept in the browser only.
- A date searched for the first time no longer keeps the server from answering others: its
  timetable is built in slices. Walking connections, the same every day, are kept for all dates
  of a feed, so on PID a new date takes 55-109 ms instead of 199-438 ms.
- Requests for many dates at once take far less memory: at most four dates are in use at a time,
  each built once. 150 step-free searches over 14 dates peak at 0.6 GB instead of 2.9 GB. Beyond 100
  waiting requests the server answers 503 with `Retry-After`; closed connections are dropped.
- Journeys leave while the page stays open: when one should have, the page asks the server again
  and marks it "Already left", or shows how late its vehicle is. The API says from when each has left
  (`leftAt`) by its own clock (`answeredAt`).

## 0.11.0 (2026-12-23)

Look around the answer: earlier and later journeys, and a word about the ones that have left.

- "Earlier" and "Later" under the journeys add the next three worth taking on either side, also
  around an empty answer and across midnight, and say when the timetable ends. In the API:
  `earlier=N`, `later=N`, and `ends` in the answer. The steps are in the page's URL.
- Between places within walking distance, the page, the API (`walk`) and the command line say how
  long the walk is, and that only journeys faster than it are listed. Before, "No journey" could
  mean "just walk".
- A long search no longer keeps the server from answering other requests.
- The journey selected is kept in the page's URL.
- Fewer missed journeys: a stop reached on foot before a vehicle got there was no longer one to
  walk on from off that vehicle. On PID 3 of 600 random searches change, one arriving 54 minutes
  earlier.
- PNG icons (192 and 512 px, and a maskable one) in the web app manifest, so the planner installs
  as an app on Android. `npm run icons` draws them from `web/favicon.svg`.
- The server keeps three dates in memory instead of two, for searches that go on into the next one.
- Journeys that have already left say so, on the page, in the API (`left`) and on the command line:
  "arrive by" a time soon from now could list some without a word. A first vehicle that is late
  by live data hasn't left yet. The page selects the first journey that can still be caught, and
  offers to leave now when none can.
- Live delays also cover rides due in the last 30 minutes, and journeys of the evening before
  when searching just after midnight. A trip that runs every night no longer shares one delay
  between last night's run and tonight's, and last night's gets it at all when searching or opening
  a board on the new date.

## 0.10.0 (2026-12-22)

Search by when you have to be there, not only by when you leave.

- Search by arrival time: "Arrive by" on the page, `--arrive-by HH:MM` on the command line,
  `arriveBy=1` in the API. It finds the journeys that leave last and are there in time, one for
  each number of transfers, or all of them in a window (`--list`).
- Both pages have an icon (`/favicon.svg`), a web app manifest (`/manifest.webmanifest`, so the
  planner can be installed as an app) and a theme colour for light and dark mode. `/favicon.ico`
  answers 204 instead of 404, so browsers that still ask for it log no error.
- A change at risk names the ride just before it and how late it is, in the list as on the map
  ("This change may be missed: tram 20 is 59 s late"). Under a minute it says the seconds:
  before, a ride 32 s late showed "on time" right above "The vehicle before is late", and the
  map could name an earlier ride that wasn't the one the change depends on.
- Golemio's rate limit (HTTP 429) pauses live delays for as long as its `Retry-After` asks
  (8 s without one, at most 60 s) instead of asking again on every search and board refresh,
  and the planner no longer sends more than the key's 20 requests in 8 s. The page, the board,
  the API (`live: "limited"`) and the CLI say the delays are paused rather than unavailable.
- A board or journey that may need several pages of live delays is asked for only when the key's
  window has room for all of them. Before, the first pages could go out and a later one be
  refused, so the board failed anyway and the spent requests made the next refusal likelier.

## 0.9.0 (2026-12-11)

The clock-change explanation now appears wherever times are shown, not only on the journey page.

- The command line says when the clocks change during a journey, as the page does, and the
  departures board (page, API `clockChange`, CLI) says so when its times cross the change.

## 0.8.0 (2026-12-09)

The first tagged release. It covers everything since 0.7.0 (14 Nov): live data from PID,
a departures board, and correct times in any time zone, on the two nights the clocks change too.

### Departures and live data
- A departures board: page (`/departures`), API (`/api/departures`) and CLI (`departures`).
  A journey's stops link to their board at that time.
- Live delays from Golemio (with `GOLEMIO_API_KEY`) on the board and in journeys, past
  Golemio's 100-departure cap. Trains show their track from live data.
- A change at risk is flagged when the vehicle before is late. Journeys are planned around
  trips that live data say are cancelled, and a fallback journey shows how to go on if a change
  is missed or a ride is cancelled. On the map: the way on is drawn dotted, cancelled rides
  faded, and the change at risk has a ring ("Show stop on map" zooms to it).

### Time zones and clock changes
- "Today" and "now" are taken in the feed's time zone, by the server and by the pages, so a
  phone set to another zone gets Prague's date and time.
- On the nights the clocks change, every time is shown and read as the clock shows it, and the
  previous day's night buses keep their real times (they were an hour off on both mornings).
- A journey during which the clocks change says so: `clockChange` in `/api/plan` and a note
  on the page ("The clocks go back from 03:00 to 02:00 during this journey, ...").

### Journeys and stations
- The stops a ride passes, walks between a station's entrances, never two walks in a row, and
  "out one entrance and in another" for step-free changes through the street.
- Times are interpolated for stops the feed gives none, and metro platform codes are filled in
  from track names.
- A new feed loads into a running server without a restart. The page shows which timetable is
  in use and warns about dates outside it.

### Tooling
- Playwright browser tests, a faster planner, and `npm run compare-journeys`, a regression
  check of journeys on the real feed against another git ref.

## 0.1.0 to 0.7.0 (9 to 14 Nov 2026)

Milestones 1 to 6 and the feed cache: RAPTOR on GTFS with a CLI, changes inside stations
from `pathways.txt`, rRAPTOR over a departure window, a web page with a map and JSON API,
step-free journeys, rides drawn along the street from `shapes.txt`, and a binary cache of the
compiled feed. These versions weren't tagged.

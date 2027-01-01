// The page: a search form, a list of journeys, and the selected one on a Leaflet map.
// Everything shown comes from the JSON API and is written with textContent, never as HTML.

import { clockChangeText, clockIn, zoneOrDevice } from "./clock.js";
import { forget, readTrips, remember, setPinned, writeTrips } from "./trips.js";

const $ = (id) => document.getElementById(id);
const form = $("search");
const status = $("status");
const results = $("results");
const suggestionsBox = $("suggestions");

const map = L.map("map", { zoomControl: true }).setView([50.0835, 14.4341], 12);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);
const drawn = L.layerGroup().addTo(map);

let journeys = [];
let stepFree = false;
/** The date of the journeys shown (YYYY-MM-DD), for links to the departures board. */
let searchDate;
/** Where the journeys shown go and start (the API's names), for searching on from a missed change or again. */
let destination;
let origin;
/** The timetable in use: { firstDate, lastDate, loadedAt, timeZone } from the API. */
let feed;

// --- form defaults and the URL --------------------------------------------------------------

const pad = (n) => String(n).padStart(2, "0");

/**
 * Today and now, first on the device's clock and again in the feed's zone once the API has said
 * which it is: a phone still set to another zone then asks about Prague's today. Not over a
 * date or time from the URL, nor one the person has already changed.
 */
const setByHand = new Set();
function defaultWhen(zone) {
  const { date, time } = clockIn(new Date(), zone);
  if (!setByHand.has("date")) $("date").value = date;
  if (!setByHand.has("time")) $("time").value = time;
}
defaultWhen(undefined);
for (const name of ["date", "time"]) $(name).addEventListener("input", () => setByHand.add(name));

const params = new URLSearchParams(location.search);
for (const name of ["from", "to", "date", "time", "window"]) {
  if (params.get(name)) {
    form.elements[name].value = params.get(name);
    setByHand.add(name);
  }
}
form.elements.arriveBy.value = params.get("arriveBy") === "1" ? "1" : "";
$("list").checked = params.get("list") === "1";
$("stepFree").checked = params.get("stepFree") === "1";

/** The window is of departures after the time, or of arrivals before it. */
function labelWindow() {
  const arrive = form.elements.arriveBy.value === "1";
  $("window-label").textContent = arrive ? "Arriving within" : "Leaving within";
  $("window").options[0].textContent = arrive ? "as late as possible" : "as soon as possible";
}
labelWindow();
for (const radio of form.elements.arriveBy) radio.addEventListener("change", labelWindow);

$("swap").addEventListener("click", () => {
  [$("from").value, $("to").value] = [$("to").value, $("from").value];
});

// --- stop name suggestions ------------------------------------------------------------------

function autocomplete(input, list) {
  let timer;
  let last = "";
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2 || q === last) return;
    timer = setTimeout(async () => {
      last = q;
      const response = await fetch(`/api/stops?${new URLSearchParams({ q, date: $("date").value })}`);
      if (!response.ok) return;
      list.replaceChildren(
        ...(await response.json()).map((name) => {
          const option = document.createElement("option");
          option.value = name;
          return option;
        }),
      );
    }, 200);
  });
}
autocomplete($("from"), $("from-list"));
autocomplete($("to"), $("to-list"));

// --- your trips -----------------------------------------------------------------------------

const storage = () => localStorage; // reading it throws where the browser blocks it
const tripName = (trip) => `${trip.from} → ${trip.to}`;

/** Changes the stored list (as it is now: another tab may have changed it) and shows it. */
function changeTrips(change) {
  writeTrips(storage, change(readTrips(storage)));
  showTrips();
}

function showTrips() {
  const trips = readTrips(storage);
  $("trips").hidden = trips.length === 0;
  $("trips").querySelector("ul").replaceChildren(...trips.map(tripItem));
}

function tripItem(trip, index) {
  const item = el("li");
  const go = el("button", "trip", tripName(trip));
  go.type = "button";
  if (trip.stepFree) go.append(" ", el("span", "", "step-free"));
  go.addEventListener("click", () => {
    if (trip.stepFree) $("stepFree").checked = true; // never turned off here: someone may need it
    feedAsked.then(() => leaveNow(trip.from, trip.to)); // now by the feed's clock
  });
  const full = `${tripName(trip)}${trip.stepFree ? ", step-free" : ""}`;
  const pin = iconButton("pin", `Pin ${full}`, () => {
    changeTrips((trips) => setPinned(trips, trip, !trip.pinned));
    const moved = readTrips(storage).findIndex((t) => t.from === trip.from && t.to === trip.to && t.stepFree === trip.stepFree);
    focusTrip(moved, ".pin");
  });
  pin.ariaPressed = String(trip.pinned);
  const remove = iconButton("remove", `Remove ${full}`, () => {
    changeTrips((trips) => forget(trips, trip));
    focusTrip(index, ".remove");
  });
  item.append(go, pin, remove);
  return item;
}

/** The buttons are new after a change: the focus goes on to the one in its place, or the last. */
function focusTrip(index, button) {
  const items = $("trips").querySelectorAll("li");
  (items[Math.min(index, items.length - 1)]?.querySelector(button) ?? $("from")).focus();
}

function iconButton(icon, label, act) {
  const button = el("button", `icon ${icon}`);
  button.type = "button";
  button.ariaLabel = label;
  button.title = label;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#${icon}`);
  svg.append(use);
  button.append(svg);
  button.addEventListener("click", act);
  return button;
}

$("trips").open = !(params.get("from") && params.get("to"));
showTrips();
window.addEventListener("storage", showTrips);

// --- searching ------------------------------------------------------------------------------

form.addEventListener("submit", (event) => {
  event.preventDefault();
  search();
});

/** The search shown (the API's parameters) and how far it was continued; undefined without an answer. */
let shown;
/** The time to be there by, as the answer gives it ("00:20 (+1)"), when searching by arrival. */
let deadline;
/** Counts the questions asked, so that an answer overtaken by a newer question is dropped. */
let asked = 0;

/** A new search from the form; `steps` (`earlier`, `later`) only when the page's URL has them. */
async function search(steps = {}, chosen = "") {
  const query = new URLSearchParams({
    from: $("from").value,
    to: $("to").value,
    date: $("date").value,
    time: $("time").value,
    window: $("window").value,
  });
  if (form.elements.arriveBy.value === "1") query.set("arriveBy", "1");
  if ($("list").checked) query.set("list", "1");
  if ($("stepFree").checked) query.set("stepFree", "1");
  history.replaceState(null, "", `?${withSteps(query, steps)}`);
  // The journeys shown are for this date and time: the feed's zone arriving later keeps them.
  setByHand.add("date");
  setByHand.add("time");

  setStatus("Searching…");
  $("trips").open = false; // the answer takes its place
  shown = undefined;
  journeys = [];
  dropRefresh();
  $("notice").hidden = true;
  $("avoided").hidden = true;
  $("left").hidden = true;
  $("as-of").hidden = true;
  showCancelled([]);
  $("more").hidden = true;
  $("walk").hidden = true;
  suggestionsBox.hidden = true;
  results.replaceChildren();
  drawn.clearLayers();
  const answer = await ask(withSteps(query, steps));
  if (!answer) return;
  shown = { query, ...steps };
  show(answer);
  changeTrips((trips) => remember(trips, { from: origin, to: destination, stepFree }));
  // The first one to still be caught, of those searched for before those added around them.
  if (journeys.length === 0) return;
  // The one chosen before a reload, or by who sent the link.
  const known = chosen ? journeys.findIndex((j) => nameOf(j) === chosen) : -1;
  select(known >= 0 ? known : suggested());
}

/** The journey to select when nobody has chosen one. */
function suggested() {
  const best = [(j) => !j.added && !j.left, (j) => !j.left, (j) => !j.added].find((is) => journeys.some(is));
  return best ? journeys.findIndex(best) : 0;
}

/** A journey in the page's URL: "12:19-13:05-191", its times and its lines. */
function nameOf(journey) {
  const lines = journey.legs.filter((l) => l.kind === "ride").map((l) => l.line);
  return [journey.departure, journey.arrival, ...lines].join("-");
}

/** The page's URL: the search shown, how far it was continued and, if not the suggested one, the journey selected. */
function showUrl(selected) {
  if (!shown) return;
  const url = withSteps(shown.query, shown);
  if (selected !== suggested()) url.set("journey", nameOf(journeys[selected]));
  history.replaceState(null, "", `?${url}`);
}

/** The search with `earlier` and `later`, as the API and the page's URL take them (0 left out). */
function withSteps(query, { earlier = 0, later = 0 }) {
  const all = new URLSearchParams(query);
  if (Number(earlier) !== 0) all.set("earlier", earlier);
  if (Number(later) !== 0) all.set("later", later);
  return all;
}

/** Asks for journeys: { body, ms }, or undefined when that failed (it is said) or was overtaken. */
async function ask(query) {
  const mine = ++asked;
  const started = performance.now();
  let response;
  let body;
  try {
    response = await fetch(`/api/plan?${query}`);
    body = await response.json();
  } catch {
    if (mine === asked) setStatus("The server can't be reached.", true);
    return undefined;
  }
  if (mine !== asked) return undefined;
  if (!response.ok) {
    setStatus(body.error ?? `Error ${response.status}`, true);
    showSuggestions(body.suggestions ?? [], body.error ?? "");
    return undefined;
  }
  return { body, ms: Math.round(performance.now() - started) };
}

/** The server's clock when it answered last (ms), and this device's two clocks then. */
let answered = { server: 0, steady: 0, wall: 0 };
function setServerClock({ answeredAt }) {
  answered = { server: Date.parse(answeredAt), steady: performance.now(), wall: Date.now() };
}

/**
 * The server's clock now. The time since its answer comes from the clock nobody can set; that one
 * may stand still while the device sleeps, so the other counts when it says more. Set forward, that
 * only asks the server too early.
 */
function serverNow() {
  return answered.server + Math.max(performance.now() - answered.steady, Date.now() - answered.wall);
}
const due = (journey) => !journey.left && Date.parse(journey.leftAt) <= serverNow();

/** What the status says of the live delays, after the search itself. */
const LIVE = { on: " · live delays from PID", error: " · live delays unavailable", limited: " · live delays paused (too many requests to PID)" };
/** The status of the search shown, without that; and what the last answer said of them. */
let summary = "";
let live = "off";

/** Shows an answer: the list and what is said about it, but selects none of the journeys. */
function show({ body, ms }, added = "") {
  journeys = body.journeys;
  setServerClock(body);
  refreshAt = Date.parse(body.refreshAt);
  dropRefresh();
  watch();
  stepFree = body.stepFree;
  searchDate = body.date;
  destination = body.to;
  origin = body.from;
  deadline = body.arriveBy ? body.time : undefined;
  showFeed(body.feed);
  showAvoided(body.avoided ?? []);
  showMore(body.ends, body.walk);
  results.replaceChildren(...journeys.map(journeyItem));
  $("left").hidden = true;
  showCancelled([]);
  live = body.live;
  showAsOf();
  $("walk").hidden = !body.walk || journeys.length === 0;
  $("walk").textContent = body.walk ? `On foot it is about ${body.walk.minutes} min. Only journeys faster than that are listed.` : "";
  const by = deadline ? `arriving by ${deadline}` : "";
  if (journeys.length === 0) {
    const outside = feed.firstDate && (body.date < feed.firstDate || body.date > feed.lastDate);
    setStatus(
      outside
        ? `No journeys on ${day(body.date)}: the timetable covers ${day(feed.firstDate)} to ${day(feed.lastDate)}.`
        : `No${stepFree ? " step-free" : ""} journey from ${body.from} to ${body.to}${by && ` ${by}`}${body.walk ? ` is faster than walking, about ${body.walk.minutes} min` : ""}.`,
    );
    return;
  }
  showNotice(body.date);
  showLeft();
  const kind = stepFree ? " step-free" : "";
  const miss = journeys.filter((j) => j.missesDeadline).length;
  const missing = miss > 0 ? `, ${miss} of them later than that` : "";
  summary = `${body.from} → ${body.to}, ${body.date}${by && `, ${by}`}: ${journeys.length}${kind} journey${journeys.length > 1 ? "s" : ""}${missing}${added} (${ms} ms)`;
  setStatus(summary + (LIVE[live] ?? ""));
}

// --- earlier and later ----------------------------------------------------------------------

for (const side of ["earlier", "later"]) $(side).addEventListener("click", () => extend(side));

/**
 * More journeys before or after the ones shown. The search shown is asked again one step further,
 * whatever the form says by now, so the URL gives the same list. The selected journey stays
 * selected, the map stays where it is, and so does the focus, to press again.
 */
async function extend(side) {
  if (!shown || $("more").ariaBusy === "true" || $(side).ariaDisabled === "true") return;
  const steps = { earlier: shown.earlier, later: shown.later, [side]: Number(shown[side] ?? 0) + 1 };
  $("more").ariaBusy = "true";
  setStatus(`Looking for ${side} journeys…`);
  suggestionsBox.hidden = true;
  const answer = await ask(withSteps(shown.query, steps));
  $("more").ariaBusy = null;
  if (!answer) return; // the list stays as it was, and the status says why

  const before = new Set(journeys.map(identity));
  const selected = [...results.children].findIndex((item) => item.ariaSelected === "true");
  const chosen = journeys[selected] && identity(journeys[selected]);
  const open = new Set([...results.querySelectorAll("details[open]")].map((d) => d.dataset.key));

  shown = { ...shown, ...steps };
  const fresh = answer.body.journeys.filter((j) => !before.has(identity(j)));
  show(answer, before.size === 0 ? "" : fresh.length > 0 ? `, ${fresh.length} ${side} added` : `, nothing ${side} found`);
  for (const details of results.querySelectorAll("details")) details.open = open.has(details.dataset.key);

  if (journeys.length === 0) {
    history.replaceState(null, "", `?${withSteps(shown.query, steps)}`);
    return;
  }
  const still = journeys.findIndex((j) => identity(j) === chosen);
  // Nothing was selected, or it is gone (cancelled since): the first one that can be caught.
  if (still < 0) select(suggested());
  else select(still, { fit: false });
  const first = results.children[journeys.findIndex((j) => fresh.includes(j))];
  // Later ones are right above the buttons; earlier ones may be far above them.
  (side === "earlier" && first ? first : $("more")).scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
}

/** The same journey in two answers: live delays may differ, its rides and times don't. */
function identity(journey) {
  return JSON.stringify(journey.legs.map((l) => [l.line ?? "walk", l.from.name, l.departure, l.to.name, l.arrival]));
}

/** The two buttons; one that can't add any more stays, for the focus, and says why it is off. */
function showMore(ends, walk) {
  $("more").hidden = false;
  for (const side of ["earlier", "later"]) {
    const end = ends?.[side];
    $(side).ariaDisabled = end ? "true" : null;
    $(`${side}-end`).hidden = !end;
    $(`${side}-end`).textContent = end ? endText(side, end, walk) : "";
  }
}

function endText(side, { reason, date }, walk) {
  const onwards = `search from ${side === "later" ? "a later" : "an earlier"} time to go on.`;
  if (reason === "steps") return `This is as far as the list goes: ${onwards}`;
  if (reason === "time") return `Stopped here, as looking further took too long: ${onwards}`;
  const none = `No ${side} journeys${walk ? " faster than walking" : ""}`;
  if (reason === "timetable") return `${none}: the timetable ${side === "later" ? "ends" : "starts"} on ${day(date)}.`;
  return `${none} ${side === "later" ? "up to the end of" : "from the start of"} ${day(date)}.`;
}

/** When every journey shown has left, says it once (some: on each, see journeyItem). */
function showLeft() {
  const all = journeys.every((j) => j.left);
  $("left").hidden = !all;
  $("left").firstElementChild.textContent = journeys.length === 1 ? "This journey has already left." : "All of these have already left.";
}

// --- while the page stays open --------------------------------------------------------------

let watchTimer;
/** When to ask for the delays again, by the server's clock (ms); NaN when there is nothing to ask for. */
let refreshAt = NaN;
/** The question refresh waits for, if any. */
let refreshing;
const REFRESH_TIMEOUT = 15_000;
/** After a refresh without an answer, the next one (ms): twice as long after each in a row, as the server may be busy. */
const RETRY_AFTER = 30_000;
const LONGEST_RETRY = 120_000;
let retryAfter = RETRY_AFTER;

/** Stops waiting for it: it is about journeys no longer shown. */
function dropRefresh() {
  refreshing?.abort();
  refreshing = undefined;
}

/** Waits for the next of the journeys shown to leave, or for their delays to be worth asking for. */
function watch() {
  clearTimeout(watchTimer);
  const times = journeys.filter((j) => !j.left).map((j) => Date.parse(j.leftAt));
  if (!Number.isNaN(refreshAt)) times.push(refreshAt);
  if (times.length === 0) return;
  const wait = Math.min(...times) - serverNow();
  // Looks at the clock every minute: a timer stands still while the device sleeps.
  watchTimer = setTimeout(refresh, Math.min(Math.max(wait, 1000), 60_000));
}

/**
 * Asks the server again when it said the delays may be others (`refreshAt`), or when a journey should
 * have left: its vehicle may be late by now. The list stays as it is, only what changed about its
 * journeys is shown. Without an answer they leave by what was known. A page in the background waits
 * until it is looked at.
 */
async function refresh() {
  if (refreshing || document.hidden) return;
  if (!journeys.some(due) && !(refreshAt <= serverNow())) return watch();
  const shownNow = journeys;
  const mine = (refreshing = new AbortController());
  const timeout = setTimeout(() => mine.abort(), REFRESH_TIMEOUT);
  let answer;
  try {
    const response = await fetch(`/api/plan?${withSteps(shown.query, shown)}`, { signal: mine.signal });
    if (response.ok) answer = await response.json();
  } catch {
    // The server can't be reached, or takes too long: nobody asked for anything just now, so it isn't said.
  }
  clearTimeout(timeout);
  if (journeys !== shownNow) return; // another search since: it watches its own
  refreshing = undefined;
  keepingView(() => takeUp(answer));
  watch();
}

/** Shows what is new in a refresh's answer; undefined when there was none. */
function takeUp(answer) {
  const gone = (j) => (due(j) ? { ...j, left: true } : j);
  if (answer) {
    setServerClock(answer);
    refreshAt = Date.parse(answer.refreshAt);
    retryAfter = RETRY_AFTER;
    const known = new Map(answer.journeys.map((j) => [identity(j), j]));
    const cancelled = new Map((answer.avoided ?? []).map((a) => [rideName(a), a]));
    // Without live data the answer knows of no cancelled rides: the ones known stay so.
    const blind = answer.live === "error" || answer.live === "limited";
    const stays = (j) => blind && j.legs.some((l) => l.canceled);
    update(journeys.map((j) => (stays(j) ? gone(j) : (known.get(identity(j)) ?? gone(withoutLive(j, cancelled))))));
    if (!blind) showCancelled([...cancelled.values()].filter((a) => journeys.some((j) => j.legs.some((l) => l.canceled && rideName(l) === rideName(a)))));
    if (answer.live !== live) {
      // Said when it changes; not over what the status says by now of something else.
      if (status.textContent === summary + (LIVE[live] ?? "")) setStatus(summary + (LIVE[answer.live] ?? ""));
      live = answer.live;
    }
  } else {
    if (!Number.isNaN(refreshAt)) refreshAt = serverNow() + retryAfter;
    retryAfter = Math.min(retryAfter * 2, LONGEST_RETRY);
    update(journeys.map(gone));
  }
  showAsOf(!answer);
}

/** Changes the page without moving what is in view: a message may come or go above it. */
function keepingView(change) {
  const panel = results.parentElement;
  const all = () => document.querySelectorAll("header, form, #status, .leg, #more, #map");
  const top = Math.max(0, panel.getBoundingClientRect().top);
  const index = [...all()].findIndex((node) => node.getBoundingClientRect().bottom > top);
  const at = () => all()[index]?.getBoundingClientRect().top ?? 0;
  const before = at();
  change();
  panel.scrollTop += at() - before; // beside the map the panel scrolls, on a phone the page
  window.scrollBy(0, at() - before);
}

document.addEventListener("visibilitychange", refresh);

/** A ride of a journey, or one the server planned around: the same one in both. */
const rideName = (ride) => JSON.stringify([ride.mode, ride.line, ride.headsign, ride.from.name, ride.departure]);

/**
 * A journey shown that isn't in the new answer: the server plans around cancelled rides, so one of
 * its own may be. What was known live of the others is no longer.
 */
function withoutLive({ fallback, ...journey }, cancelled) {
  const legs = journey.legs.map((leg) =>
    leg.kind === "ride" ? { ...leg, delay: null, changeAtRisk: false, canceled: cancelled.has(rideName(leg)) } : leg,
  );
  return { ...journey, legs };
}

/** Rides of the journeys shown that were cancelled since the search, with a button for the others. */
function showCancelled(rides) {
  const text = rides.length > 0 ? `Cancelled since you searched: ${rideList(rides)}.` : "";
  const line = $("cancelled").firstElementChild;
  if (line.textContent !== text) {
    line.textContent = text; // read out once, not at every refresh
    closed = false;
  }
  $("cancelled").hidden = rides.length === 0;
  cancelled = new Set(rides.map(rideName));
  placeCancelled();
}

/** The rides that message names; whether its place in the page is in view; whether it was closed elsewhere. */
let cancelled = new Set();
let placeInView = true;
let closed = false;

/**
 * On a phone the message's place may be far above the journey, or the map, one is looking at. When it is about
 * the selected journey it is then at the bottom of the screen instead. It is the same element, so that it
 * is read out once, and its place keeps its height, so that nothing moves.
 */
function placeCancelled() {
  const chosen = journeys[[...results.children].findIndex((item) => item.ariaSelected === "true")];
  const float = !placeInView && !closed && !!chosen?.legs.some((l) => l.canceled && cancelled.has(rideName(l)));
  const bar = $("cancelled-bar");
  if (float === bar.classList.contains("floating")) return;
  $("cancelled-place").style.height = float ? `${$("cancelled-place").offsetHeight}px` : "";
  bar.classList.toggle("floating", float);
  $("cancelled-close").hidden = !float;
}

new IntersectionObserver(
  (entries) => {
    placeInView = entries.at(-1).intersectionRatio >= 0.5;
    placeCancelled();
  },
  { threshold: [0, 0.5, 1] },
).observe($("cancelled-place"));

$("cancelled-close").addEventListener("click", () => {
  closed = true;
  placeCancelled();
  results.querySelector("[aria-selected=true]")?.focus({ preventScroll: true }); // the button goes
});

/** The search shown, asked again: the journeys the server finds now, in place of those shown. */
$("replan").addEventListener("click", async () => {
  setStatus("Searching…");
  status.focus(); // the button goes
  const answer = await ask(withSteps(shown.query, shown));
  if (!answer) return;
  show(answer);
  if (journeys.length > 0) select(suggested());
  else drawn.clearLayers();
});

/** How old the delays shown are, to the second; `stuck` when the last try to refresh them failed. */
function showAsOf(stuck = false) {
  $("as-of").hidden = live !== "on" || journeys.length === 0;
  if (stuck) return void ($("as-of").textContent = `${asOf}. They can't be updated now, trying again.`);
  asOf = `Delays as of ${new Date(answered.server).toLocaleTimeString("en-GB", { timeZone: zoneOrDevice(feed?.timeZone) })}`;
  $("as-of").textContent = `${asOf}.`;
}
let asOf = "";

/** Puts what is new about the journeys shown in their places; what is selected, open and focused stays so. */
function update(next) {
  const allLeft = (list) => list.every((j) => j.left);
  const turned = allLeft(journeys) !== allLeft(next); // said once instead of on each, or back
  const before = journeys;
  journeys = next;
  next.forEach((journey, i) => {
    const old = results.children[i];
    if (!turned && JSON.stringify(journey) === JSON.stringify(before[i])) return;
    const item = journeyItem(journey, i);
    item.ariaSelected = old.ariaSelected;
    const open = new Set([...old.querySelectorAll("details[open]")].map((d) => d.dataset.key));
    for (const details of item.querySelectorAll("details")) details.open = open.has(details.dataset.key);
    const focus = sameControl(old, item, document.activeElement);
    old.replaceWith(item);
    focus?.focus({ preventScroll: true });
  });
  showLeft();
  const selected = [...results.children].findIndex((item) => item.ariaSelected === "true");
  if (selected < 0) return;
  showUrl(selected); // the suggested one may be another now
  const drawnFrom = ({ legs, fallback }) => JSON.stringify([legs, fallback]);
  if (drawnFrom(before[selected]) !== drawnFrom(next[selected])) keepingPopup(() => draw(next[selected], { fit: false }));
}

/**
 * The control of a journey's new item that `active` is in the old one: by its kind and text, as a
 * warning come or gone moves the others. The item itself when it is gone; undefined if `active` isn't in it.
 */
function sameControl(old, item, active) {
  if (!old.contains(active)) return undefined;
  const alike = (node) => [...node.querySelectorAll(active.tagName)].filter((c) => c.textContent === active.textContent);
  return (active !== old && alike(item)[alike(old).indexOf(active)]) || item;
}

/** Draws the map anew with the popup that is open, if any, open again at the same stop. */
function keepingPopup(redraw) {
  const at = popupAt;
  redraw();
  if (!at) return;
  // The last one is the one on top: a red ring lies over the stop's dot.
  const same = drawn.getLayers().filter((l) => l.getPopup?.() && l.getLatLng?.().equals(at)).at(-1);
  if (!same) return;
  same.getPopup().options.autoPan = false; // the map stays where it is
  same.openPopup();
}
/** Where the popup open on the map is, if one is. */
let popupAt;
map.on("popupopen", ({ popup }) => (popupAt = popup.getLatLng()));
map.on("popupclose", () => (popupAt = undefined));

/** A trip, leaving at this moment, whatever was asked before. */
function leaveNow(from, to) {
  [$("from").value, $("to").value] = [from, to];
  form.elements.arriveBy[0].checked = true; // "Leave at": .value = "" does nothing in Chromium
  labelWindow();
  setByHand.clear();
  defaultWhen(feed?.timeZone);
  search();
  $("status").focus(); // the button is gone
}
$("leave-now").addEventListener("click", () => leaveNow(origin, destination));

/** Rides live data said are cancelled, which the journeys shown were planned around. */
function showAvoided(avoided) {
  const box = $("avoided");
  box.hidden = avoided.length === 0;
  if (box.hidden) return;
  const what = avoided.length === 1 ? "a cancelled trip" : `${avoided.length} cancelled trips`;
  box.textContent = `Planned around ${what}: ${rideList(avoided)}.`;
}

const rideList = (rides) => rides.map((r) => `${r.mode} ${r.line} at ${r.departure} from ${stopName(r.from)}`).join(", ");

/**
 * A date outside the timetable can still have journeys: PID's trains are published for the
 * whole year, the rest two weeks ahead. Then the journeys shown may not be the best ones.
 */
function showNotice(date) {
  if (!feed?.firstDate) return;
  const where =
    date > feed.lastDate
      ? `after the timetable's last date, ${day(feed.lastDate)}`
      : date < feed.firstDate
        ? `before the timetable's first date, ${day(feed.firstDate)}`
        : "";
  if (!where) return;
  const notice = $("notice");
  notice.textContent =
    `${day(date)} is ${where}: only lines whose timetables reach that day are included, ` +
    "so a better journey may be missing.";
  notice.hidden = false;
}

function setStatus(text, error = false) {
  status.textContent = text;
  status.classList.toggle("error", error);
}

/** "from: no stop called ..." comes with names to choose from; a click fills the field. */
function showSuggestions(names, error) {
  if (names.length === 0) return;
  const field = error.startsWith("to") ? $("to") : $("from");
  suggestionsBox.replaceChildren(
    ...names.map((name) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = name;
      button.addEventListener("click", () => {
        field.value = name;
        search();
      });
      return button;
    }),
  );
  suggestionsBox.hidden = false;
}

// --- the timetable in use -------------------------------------------------------------------

/** "2026-11-30" -> "30 Nov 2026". */
function day(iso) {
  return new Date(`${iso}T00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * In the footer: the dates the timetable covers and when the server loaded it. Every answer
 * carries this, so after the server swaps in a new download the page shows the new one.
 */
function showFeed(info) {
  if (!info) return;
  const zoneChanged = info.timeZone !== feed?.timeZone;
  feed = info;
  if (zoneChanged) defaultWhen(info.timeZone);
  const box = $("feed");
  const loaded = new Date(info.loadedAt).toLocaleString("en-GB", {
    timeZone: zoneOrDevice(info.timeZone),
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const today = clockIn(new Date(), info.timeZone).date;
  let text;
  let warn = false;
  if (!info.firstDate) {
    text = "no dates with service";
    warn = true;
  } else if (today > info.lastDate) {
    text = `ended on ${day(info.lastDate)}`;
    warn = true;
  } else if (today < info.firstDate) {
    text = `starts on ${day(info.firstDate)}`;
    warn = true;
  } else {
    text = `valid ${day(info.firstDate)} to ${day(info.lastDate)}`;
  }
  box.textContent = `, ${text} (loaded ${loaded})`;
  box.classList.toggle("warn", warn);
}

// A search answered first already told us, and may be newer.
const feedAsked = fetch("/api/feed")
  .then((response) => (response.ok ? response.json() : undefined))
  .then((info) => feed || showFeed(info), () => {});

// --- showing journeys -----------------------------------------------------------------------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A hex colour from the feed, or undefined (never trusted as arbitrary CSS). */
function color(hex) {
  return /^[0-9A-F]{6}$/i.test(hex) ? `#${hex}` : undefined;
}

function stopName(stop) {
  return stop.platform ? `${stop.name} (${stop.platform})` : stop.name;
}

function journeyItem(journey, index) {
  const item = el("li", "journey");
  item.tabIndex = 0;
  item.setAttribute("role", "option");
  item.setAttribute("aria-selected", "false");

  const title = el("h2");
  title.append(el("span", "", `${journey.departure} → ${journey.arrival}`));
  const changes = journey.transfers === 0 ? "direct" : `${journey.transfers} change${journey.transfers > 1 ? "s" : ""}`;
  title.append(el("span", "meta", `${journey.minutes} min · ${changes}`));
  item.append(title);
  if (journey.left && !journeys.every((j) => j.left)) {
    item.classList.add("gone");
    item.append(el("p", "left-note", "Already left"));
  }
  if (journey.missesDeadline) item.append(el("p", "late-note", `Arrives after ${deadline}`));
  if (journey.clockChange) item.append(el("p", "clock-note", clockChangeText(journey.clockChange, "journey")));

  const legs = el("ol", "legs");
  for (const leg of journey.legs) {
    const row = el("li", "leg");
    const time = el("span", "time", leg.departure);
    // Live, for rides of the next hour: "+3 min" or "on time" under the time.
    if (leg.kind === "ride" && leg.delay !== null && !leg.canceled) {
      const late = delayText(leg.delay);
      time.append(el("span", late === "on time" ? "delay on-time" : "delay", late));
    }
    row.append(time);
    if (leg.kind === "walk") {
      row.append(el("span", "badge walk", "walk"));
      const where =
        leg.from.name === leg.to.name && !leg.from.platform && !leg.to.platform
          ? `change platforms at ${leg.from.name}`
          : `${stopName(leg.from)} → ${stopName(leg.to)}`;
      // Muzeum step-free: up one lift to the street and down another. Hlavní nádraží: out of one
      // side platform's gates and into the other's, through the shared vestibule.
      const street = leg.street ? ", out one entrance and in another" : "";
      row.append(el("span", "", `${leg.minutes} min: ${where}${street}`));
    } else {
      const badge = el("span", "badge", leg.line);
      badge.title = leg.mode;
      if (color(leg.color)) badge.style.background = color(leg.color);
      if (color(leg.textColor)) badge.style.color = color(leg.textColor);
      row.append(badge);
      const towards = leg.headsign ? ` towards ${leg.headsign}` : "";
      // Where one gets on links to that stop's departures at that time: the other ways to go.
      const text = el("span");
      text.append(boardLink(leg.from, leg.departure), ` → ${stopName(leg.to)}, ${leg.arrival}${towards}`);
      // In a step-free search, say where the feed doesn't confirm access (it never shows "no").
      if (stepFree && leg.access === "unknown") text.append(el("span", "unconfirmed", " · step-free access not confirmed"));
      if (leg.access === "yes") badge.title += " · step-free";
      row.append(text);
      const legIndex = journey.legs.indexOf(leg);
      if (leg.canceled) row.append(riskLine(`${leg.mode} ${leg.line} at ${leg.departure} is canceled`, index, legIndex));
      else if (leg.changeAtRisk) row.append(riskLine(capitalized(riskWarning(journey.legs, legIndex)), index, legIndex));
      if (journey.fallback?.leg === legIndex) row.append(fallbackLine(journey.fallback, index));
      if (leg.passed.length > 0) {
        const details = passedList(leg.passed);
        details.dataset.key = `${leg.line} ${leg.from.name} ${leg.departure}`;
        row.append(details);
      }
    }
    legs.append(row);
  }
  item.append(legs);

  item.addEventListener("click", () => select(index));
  item.addEventListener("keydown", (event) => {
    if (event.target !== item) return; // Enter on a link inside follows the link
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      select(index);
    }
  });
  return item;
}

/**
 * A time of the journey as a date and a clock: "08:05" on the search date, or "00:10 (+1)" the
 * day after (a journey past midnight). Undefined when it can't be read.
 */
function dateAndClock(time) {
  const [, clock, days = "0"] = /^(\d{1,2}:\d{2})(?: \(([+-]?\d+)\))?$/.exec(time) ?? [];
  if (!clock || !searchDate) return undefined;
  const [y, m, d] = searchDate.split("-").map(Number);
  const date = new Date(y, m - 1, d + Number(days));
  return { date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`, time: clock };
}

/** The departures board of a stop at a time of the journey. */
function boardUrl(stop, time) {
  const at = dateAndClock(time);
  return `/departures?${new URLSearchParams(at ? { stop: stop.name, ...at } : { stop: stop.name })}`;
}

/**
 * Under a cancelled ride or a change at risk: how to go on without it, from where the ride
 * before leaves one (or where the journey starts), with a link that searches from there.
 */
function fallbackLine(fallback, index) {
  const box = el("span", "fallback");
  const lead = fallbackLead(fallback);
  const rides = fallback.journey?.legs.filter((l) => l.kind === "ride") ?? [];
  if (!fallback.journey) {
    box.append(`${lead}: nothing more from ${stopName(fallback.from)} today. `);
  } else if (rides.length === 0) {
    box.append(`${lead}: walk from ${stopName(fallback.from)}, arriving ${fallback.journey.arrival}. `);
  } else {
    const how = rides.map((r) => `${r.mode} ${r.line} at ${r.departure} from ${stopName(r.from)}`).join(", then ");
    const later = fallback.later > 0 ? ` (${fallback.later} min later)` : "";
    box.append(`${lead}: ${how}, arriving ${fallback.journey.arrival}${later}. `);
  }
  // From when the journey found leaves: searching from the stop's name at the time one gets off
  // would offer the vehicle that may be gone again, from the stop's other platforms.
  const at = dateAndClock(fallback.journey?.departure ?? fallback.at);
  if (at && destination) {
    const query = new URLSearchParams({ from: fallback.from.name, to: destination, ...at, window: "0" });
    if (stepFree) query.set("stepFree", "1");
    const link = el("a", "", "Search from there");
    link.href = `/?${query}`;
    box.append(link);
  }
  // The way on is drawn with the journey (dotted); this zooms the map to it.
  if (fallback.journey) {
    const button = el("button", "map-link", "Show on map");
    button.type = "button";
    button.addEventListener("click", (event) => {
      event.stopPropagation(); // the journey's own click would fit the map to all of it
      select(index, { fit: false });
      showMap();
      whenStill(() => map.fitBounds(fallbackBounds, { padding: [30, 30], animate: !reducedMotion() }));
    });
    box.append(" ", button);
  }
  return box;
}

/**
 * The warning under a cancelled ride or a change at risk, with a button that zooms the map to
 * the red ring where it is boarded and opens its popup (the warning, the departures from there).
 */
function riskLine(text, index, legIndex) {
  const line = el("span", "risk", `${text} `);
  const button = el("button", "map-link", "Show stop on map");
  button.type = "button";
  button.addEventListener("click", (event) => {
    event.stopPropagation(); // the journey's own click would fit the map to all of it
    select(index, { fit: false });
    const ring = riskRings.get(legIndex);
    if (!ring) return;
    showMap();
    whenStill(() => {
      // Close enough to see the platforms and the streets around them, never further out.
      map.setView(ring.getLatLng(), Math.max(map.getZoom(), RISK_ZOOM), { animate: !reducedMotion() });
      ring.openPopup();
    });
  });
  line.append(button);
  return line;
}

const RISK_ZOOM = 17;

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Runs `move` once the map isn't zooming: Leaflet ignores a zoom asked for during its zoom
 * animation (after a search, or a click on another journey). It starts that animation on the next
 * frame, so this looks a frame later too.
 */
function whenStill(move) {
  requestAnimationFrame(() => {
    if (map.getPane("mapPane").classList.contains("leaflet-zoom-anim")) map.once("zoomend", move);
    else move();
  });
}

/** On a phone the map is under the list: bring it into view. */
function showMap() {
  $("map").scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
}

function fallbackLead(fallback) {
  return fallback.reason === "canceled" ? "Instead" : "If you miss it";
}

function boardLink(stop, time) {
  const link = el("a", "stop-link", stopName(stop));
  link.href = boardUrl(stop, time);
  link.title = `Departures from ${stop.name} at ${time}`;
  return link;
}

/** A dot's popup on the map: the stop, its time, and a link to its departures. */
function dotPopup(stop, time) {
  const box = el("div", "dot-popup");
  box.append(el("strong", "", `${time} ${stopName(stop)}`), el("br"));
  const link = el("a", "", "Departures from here");
  link.href = boardUrl(stop, time);
  box.append(link);
  return box;
}

/** "+3 min", "on time", "-1 min" (early) from seconds late, as the departures board says it. */
function delayText(seconds) {
  const minutes = Math.trunc(seconds / 60); // under a minute either way is on time
  return minutes === 0 ? "on time" : minutes > 0 ? `+${minutes} min` : `${minutes} min`;
}

/** "3 stops in between", opened to list them with their times. */
function passedList(passed) {
  const details = el("details", "passed");
  details.append(el("summary", "", `${passed.length} stop${passed.length > 1 ? "s" : ""} in between`));
  const list = el("ol");
  for (const stop of passed) {
    const item = el("li");
    item.append(el("span", "time", stop.arrival), el("span", "", stopName(stop)));
    list.append(item);
  }
  details.append(list);
  // Opening the list shouldn't count as a key press on the journey (Enter/Space selects it).
  details.addEventListener("keydown", (event) => event.stopPropagation());
  return details;
}

/**
 * Selects a journey and draws it. `fit: false` leaves the map where it is, for a caller that
 * moves it itself: while Leaflet animates a zoom it ignores the next one, so fitting the whole
 * journey first would swallow the caller's own move.
 */
function select(index, { fit = true } = {}) {
  [...results.children].forEach((item, i) => item.setAttribute("aria-selected", String(i === index)));
  showUrl(index);
  placeCancelled();
  draw(journeys[index], { fit });
}

/** Where the selected journey's way on without its ride at risk is drawn ([] when there's none). */
let fallbackBounds = [];
/** The selected journey's red rings, by the index of the ride at risk they mark. */
const riskRings = new Map();

function draw(journey, { fit = true } = {}) {
  drawn.clearLayers();
  riskRings.clear();
  // First, so the journey itself is drawn over it where the two share a street.
  fallbackBounds = journey.fallback?.journey ? drawFallback(journey.fallback) : [];
  const bounds = [...fallbackBounds];
  journey.legs.forEach((leg, i) => {
    const canceled = leg.kind === "ride" && leg.canceled;
    const line =
      leg.kind === "walk"
        ? L.polyline(leg.path, { color: "#6b7280", weight: 4, dashArray: "6 6" })
        : canceled
          ? // Faded and broken: it won't run.
            L.polyline(leg.path, { color: color(leg.color) ?? "#0b5cad", weight: 6, opacity: 0.35, dashArray: "12 8", className: "canceled-leg" })
          : L.polyline(leg.path, { color: color(leg.color) ?? "#0b5cad", weight: 6, opacity: 0.9 });
    // Tooltips get an element, not a string: Leaflet puts a string in as HTML, and the names come
    // from the feed.
    line.bindTooltip(el("span", "", leg.kind === "walk" ? `walk ${leg.minutes} min` : `${leg.mode} ${leg.line}${canceled ? " (canceled)" : ""}`));
    line.addTo(drawn);
    bounds.push(...leg.path);
    // Small dots in the line's colour where the vehicle stops on the way.
    for (const stop of leg.kind === "ride" ? leg.passed : []) {
      L.circleMarker([stop.lat, stop.lon], {
        radius: 3.5,
        color: color(leg.color) ?? "#0b5cad",
        weight: 2,
        fillColor: "#fff",
        fillOpacity: 1,
        className: "passed-stop",
      })
        .bindTooltip(el("span", "", `${stop.arrival} ${stopName(stop)}`))
        .addTo(drawn);
    }
    // A dot where each leg starts, a bigger one at the end of the journey. They sit on the
    // stops themselves: a line drawn along the street may start a few metres beside the stop.
    L.circleMarker([leg.from.lat, leg.from.lon], { radius: i === 0 ? 7 : 5, color: "#1c2430", weight: 2, fillColor: "#fff", fillOpacity: 1 })
      .bindTooltip(el("span", "", `${leg.departure} ${stopName(leg.from)}`))
      .bindPopup(dotPopup(leg.from, leg.departure))
      .addTo(drawn);
  });
  // The layout may have changed since the map was created (results appearing, a rotated phone);
  // without this, fitBounds works with the old size and cuts the route off.
  map.invalidateSize();
  const last = journey.legs[journey.legs.length - 1];
  L.circleMarker([last.to.lat, last.to.lon], { radius: 7, color: "#1c2430", weight: 2, fillColor: "#1c2430", fillOpacity: 1 })
    .bindTooltip(el("span", "", `${last.arrival} ${stopName(last.to)}`))
    .bindPopup(dotPopup(last.to, last.arrival))
    .addTo(drawn);
  // Last, so they lie over every line and dot: where the journey may break.
  journey.legs.forEach((leg, i) => {
    const warning = riskWarning(journey.legs, i);
    if (warning) riskRings.set(i, drawRisk(leg, warning));
  });
  if (fit) map.fitBounds(bounds, { padding: [30, 30], animate: !reducedMotion() });
}

/**
 * What may go wrong where a ride is boarded, for the map and the list: "bus 300 is canceled", or
 * for a change at risk the vehicle before and how late it is ("tram 1 is +2 min late", "tram 1
 * is 32 s late"). Undefined when nothing is.
 */
function riskWarning(legs, index) {
  const leg = legs[index];
  if (leg.kind !== "ride") return undefined;
  if (leg.canceled) return `${leg.mode} ${leg.line} is canceled`;
  if (!leg.changeAtRisk) return undefined;
  // The ride just before, the one the server compared this ride with. A tight change can be
  // missed by seconds that its time rounds to "on time", so those are said in seconds.
  const before = legs
    .slice(0, index)
    .reverse()
    .find((l) => l.kind === "ride");
  const why =
    before && !before.canceled && before.delay > 0
      ? `${before.mode} ${before.line} is ${lateText(before.delay)} late`
      : "the vehicle before is late";
  return `this change may be missed: ${why}`;
}

/** "+2 min" from a minute on, as under a ride's time; "32 s" under a minute. */
function lateText(seconds) {
  return seconds >= 60 ? delayText(seconds) : `${Math.round(seconds)} s`;
}

function capitalized(text) {
  return text[0].toUpperCase() + text.slice(1);
}

/**
 * A warning ring where a ride at risk is boarded, with a soft halo so it is seen at a glance.
 * Returns the ring.
 */
function drawRisk(leg, warning) {
  const at = [leg.from.lat, leg.from.lon];
  // The colours come from the stylesheet (--error), so they follow dark mode.
  L.circleMarker(at, { radius: 16, stroke: false, fillOpacity: 0.2, interactive: false, className: "risk-halo" }).addTo(drawn);
  // On a phone a tap opens the popup, not the tooltip: the warning is said in both.
  const popup = dotPopup(leg.from, leg.departure);
  popup.prepend(el("span", "risk", capitalized(warning)), el("br"));
  return L.circleMarker(at, { radius: 8, weight: 3, fillColor: "#fff", fillOpacity: 1, className: "risk-stop" })
    // Above the dot and wrapped: on a narrow map a long line to the side runs off the edge.
    // An element, not a string: Leaflet puts a string in as HTML, and the names come from the feed.
    .bindTooltip(el("span", "", `${leg.departure} ${stopName(leg.from)} · ${warning}`), { direction: "top", offset: [0, -10], className: "risk-tooltip" })
    .bindPopup(popup)
    .addTo(drawn);
}

/**
 * The way on if a change is missed (or a ride is cancelled), dotted in each line's colour, with
 * a small dot where each of its rides is boarded. Returns the points drawn, for fitting the map.
 */
function drawFallback(fallback) {
  const lead = fallbackLead(fallback);
  const points = [];
  for (const leg of fallback.journey.legs) {
    const ride = leg.kind === "ride";
    const lineColor = ride ? (color(leg.color) ?? "#0b5cad") : "#6b7280";
    L.polyline(leg.path, {
      color: lineColor,
      weight: ride ? 5 : 3,
      opacity: 0.85,
      dashArray: ride ? "1 10" : "1 7",
      lineCap: "round",
      className: "fallback-leg",
    })
      .bindTooltip(el("span", "", `${lead}: ${ride ? `${leg.mode} ${leg.line} at ${leg.departure}` : `walk ${leg.minutes} min`}`))
      .addTo(drawn);
    points.push(...leg.path);
    if (!ride) continue;
    L.circleMarker([leg.from.lat, leg.from.lon], { radius: 4, color: lineColor, weight: 2, fillColor: "#fff", fillOpacity: 1, className: "fallback-stop" })
      .bindTooltip(el("span", "", `${lead}: ${leg.departure} ${stopName(leg.from)}`))
      .bindPopup(dotPopup(leg.from, leg.departure))
      .addTo(drawn);
  }
  return points;
}

// A search in the URL without a date or time waits for the feed's zone to fill them in.
if (params.get("from") && params.get("to")) {
  const steps = { earlier: params.get("earlier") ?? 0, later: params.get("later") ?? 0 };
  if (params.get("date") && params.get("time")) search(steps, params.get("journey"));
  else feedAsked.then(() => search(steps, params.get("journey")));
}

// Reach: everywhere one gets from a stop within a time, as coloured areas on the map, or where two people can
// meet; or, with "Arrive by", from where one is at a stop by a time. The server gives the times to the stops once (up to the slider's end); the slider, a press on
// the map and "How long to" are answered here from those. Everything is written with textContent, never as HTML.

import { clockIn, leaveByText } from "./clock.js";
import { BANDS, later, meetingPlaces, nameKey, paint, prepare, tileTimes, timeAt } from "./reach-field.js";

const $ = (id) => document.getElementById(id);
const form = $("search");
const slider = $("within");
const LONGEST = Number(slider.max);
/** Pixels between the points a tile's times are worked out at: closer far out, where the walks are small. */
const stepAt = (zoom) => (zoom < 12 ? 2 : 4);

// The rest needs the map: say so rather than do nothing.
if (!window.L) {
  $("status").textContent = "The map can't be loaded. Check the connection and open the page again.";
  $("status").classList.add("error");
}

const map = L.map("map").setView([50.0835, 14.4341], 11);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  className: "base",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);
const markers = L.layerGroup().addTo(map);

/**
 * The answer shown: { query, at, people: [{ name, area }] } with one or two people, or undefined. With `query.arriveBy`
 * their `name` is where they go, not where they set off, and the times are those to it. `at` is the instant of the time asked.
 */
let shown;
let feed;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** The slider starts at 0, to line up with the colours under it, but nothing is that near. */
const within = () => Math.max(5, Number(slider.value));
/** Rounded up, so that "30 min" is within 30 minutes on the map too. */
const minutes = (seconds) => `${Math.ceil(seconds / 60)} min`;

// --- the coloured areas ---------------------------------------------------------------------

/** Each tile keeps its times, so that moving the slider only colours it again. */
const Field = L.GridLayer.extend({
  initialize(options) {
    L.GridLayer.prototype.initialize.call(this, options);
    this.live = new Map();
    this.on("tileunload", ({ tile }) => this.live.delete(tile));
  },
  createTile(coords) {
    const canvas = el("canvas");
    canvas.width = canvas.height = this.getTileSize().x;
    if (shown) {
      const step = stepAt(coords.z);
      this.live.set(canvas, { step, times: shown.people.map(({ area }) => tileTimes(area, coords, step)).reduce(later) });
      this.colour(canvas);
    }
    return canvas;
  },
  colour(canvas) {
    const context = canvas.getContext("2d");
    const image = context.createImageData(canvas.width, canvas.height);
    const { step, times } = this.live.get(canvas);
    paint(times, step, within() * 60, image.data, canvas.width);
    context.putImageData(image, 0, 0);
  },
  recolour() {
    for (const canvas of this.live.keys()) this.colour(canvas);
  },
});
const field = new Field({ className: "field", zIndex: 2, maxZoom: 19, updateWhenZooming: false }).addTo(map);

$("legend").append(
  ...BANDS.map(({ upTo, color }) => {
    const item = el("li");
    const swatch = el("i");
    swatch.style.background = `rgb(${color.join(" ")})`;
    item.append(swatch, String(upTo / 60));
    return item;
  }),
);

let painting = 0;
slider.addEventListener("input", () => {
  showWithin();
  cancelAnimationFrame(painting);
  painting = requestAnimationFrame(() => field.recolour());
});
slider.addEventListener("change", () => {
  slider.value = within();
  if (!shown) return;
  showUrl();
  showStatus();
});

function showWithin() {
  $("within-text").textContent = `${within()} min`;
  slider.setAttribute("aria-valuetext", `${within()} minutes`);
  [...$("legend").children].forEach((item, i) => item.classList.toggle("off", i > 0 && BANDS[i - 1].upTo >= within() * 60));
}

// --- the form and the URL -------------------------------------------------------------------

const setByHand = new Set();
for (const name of ["date", "time"]) $(name).addEventListener("input", () => setByHand.add(name));
/** Today and now by the device's clock, then in the feed's zone once known; not over what the person or the URL set. */
function defaultWhen(zone) {
  const now = clockIn(new Date(), zone);
  for (const name of ["date", "time"]) if (!setByHand.has(name)) $(name).value = now[name];
}

const params = new URLSearchParams(location.search);
if (params.get("to")) {
  form.elements.arriveBy.value = "1";
  params.set("from", params.get("to"));
}
for (const name of ["from", "with", "date", "time", "window"]) {
  if (!params.get(name)) continue;
  $(name).value = params.get(name);
  if ($(name).value) setByHand.add(name); // a date or time the field takes
}
if (!$("window").value) $("window").value = "60"; // not one of the choices
$("stepFree").checked = params.get("stepFree") === "1";
if (Number(params.get("within")) > 0) slider.value = params.get("within");
showWithin();
defaultWhen(undefined);

function labelForm() {
  const arrive = form.elements.arriveBy.value === "1";
  $("from-label").textContent = arrive ? "To" : "From";
  $("with-label").firstElementChild.textContent = arrive ? "And someone else to" : "Meeting someone from";
  $("window-label").textContent = arrive ? "Being there" : "Setting off";
  $("window").options[0].textContent = arrive ? "some time in the hour before" : "some time in the hour after";
  $("window").options[1].textContent = arrive ? "by just that time" : "at just that time";
}
labelForm();
for (const radio of form.elements.arriveBy) radio.addEventListener("change", labelForm);

function autocomplete(input, list) {
  let timer;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) return;
    timer = setTimeout(async () => {
      const names = await stopNames(q).catch(() => []);
      list.replaceChildren(
        ...names.map((name) => {
          const option = el("option");
          option.value = name;
          return option;
        }),
      );
    }, 200);
  });
}
for (const name of ["from", "with", "to"]) autocomplete($(name), $(`${name}-list`));

async function stopNames(q) {
  const response = await fetch(`/api/stops?${new URLSearchParams({ q })}`);
  if (!response.ok) throw new Error(`stops: ${response.status}`);
  return response.json();
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  search();
});

/** The link says `to` when arriving, as the API does. */
function showUrl() {
  const { from, arriveBy, ...rest } = shown.query;
  history.replaceState(null, "", `?${new URLSearchParams({ [arriveBy ? "to" : "from"]: from, ...rest, within: String(within()) })}`);
}

// --- asking ---------------------------------------------------------------------------------

/** Stops the questions asked before, so that an old answer never replaces a newer one. */
let asking = new AbortController();

let searched = false;

async function search() {
  searched = true;
  asking.abort();
  asking = new AbortController();
  const { signal } = asking;
  const query = { from: $("from").value.trim(), date: $("date").value, time: $("time").value, window: $("window").value };
  if ($("with").value.trim()) query.with = $("with").value.trim();
  if ($("stepFree").checked) query.stepFree = "1";
  if (form.elements.arriveBy.value === "1") query.arriveBy = "1";
  setByHand.add("date").add("time");
  shown = { query, people: [] };
  showUrl();
  clear();
  setStatus("Working it out…");
  const names = query.with ? ["from", "with"] : ["from"];
  try {
    const answers = await Promise.all(names.map((name) => ask(name, query, signal)));
    if (signal.aborted) return;
    const wrong = answers.find((a) => a.error);
    if (wrong) {
      setStatus(wrong.error, true);
      showSuggestions(wrong.suggestions ?? [], wrong.name);
      return;
    }
    show(query, answers);
  } catch {
    if (!signal.aborted) setStatus("The server can't be reached. Try again.", true);
  }
}

async function ask(name, { date, time, window, stepFree = "", arriveBy, ...places }, signal) {
  const asked = new URLSearchParams({ [arriveBy ? "to" : "from"]: places[name], date, time, window, stepFree, within: LONGEST });
  const response = await fetch(`/api/reach?${asked}`, { signal });
  const body = await response.json();
  if (response.ok) return { name, body };
  // The API knows only "from" or "to": say which of the two it is.
  const second = arriveBy ? "and someone else to:" : "meeting someone from:";
  return { name, error: name === "with" ? String(body.error).replace(/^(from|to):/, second) : body.error, suggestions: body.suggestions };
}

function clear() {
  shown = undefined;
  field.redraw();
  markers.clearLayers();
  map.closePopup();
  $("answer").hidden = true;
  $("notice").hidden = true;
  $("suggestions").hidden = true;
  $("told").textContent = "";
}

function show(query, answers) {
  const people = answers.map(({ body }) => ({ name: body.from ?? body.to, area: prepare(body) }));
  answers.forEach(({ name, body }) => ($(name).value = query[name] = body.from ?? body.to));
  shown = { query, people, at: answers[0].body.at };
  showFeed(answers[0].body.feed);
  showNotice(answers[0].body.date); // the day searched: before 03:00 a time to arrive by is the evening before's
  showUrl();
  field.redraw();
  drawPeople();
  $("answer").hidden = false;
  $("how-long").textContent = query.arriveBy ? "How long from…" : "How long to…";
  $("meeting").hidden = people.length < 2;
  $("meeting").firstElementChild.textContent = query.arriveBy ? "Best places for both" : "Best places to meet";
  if (people.length === 2) showPlaces();
  showStatus();
  fit();
}

const count = (n) => `${n.toLocaleString("en-GB")} stop${n === 1 ? "" : "s"}`;

function showStatus() {
  const { people, query } = shown;
  const limit = within() * 60;
  const [first, second] = people.map(({ area }) => new Map(area.places.map((s) => [s.id, s.there])));
  const both = [...first].filter(([id, t]) => Math.max(t, second ? (second.get(id) ?? Infinity) : 0) <= limit).length;
  const kind = query.stepFree ? " step-free" : "";
  const usually = query.window === "0" ? "" : " usually";
  if (query.arriveBy) {
    const by = query.window === "0" ? `by ${query.time}` : `by some time in the hour before ${query.time}`;
    setStatus(
      people.length === 2
        ? `${people[0].name} and ${people[1].name}, there ${by}: ${count(both)}${kind} within ${within()} min of both.`
        : `To ${people[0].name}, there ${by}: ${count(both)}${kind}${usually} within ${within()} min.`,
    );
    return;
  }
  const when = query.window === "0" ? `at ${query.time}` : `in the hour after ${query.time}`;
  setStatus(
    people.length === 2
      ? `${people[0].name} and ${people[1].name}, setting off ${when}: both reach ${count(both)}${kind} within ${within()} min.`
      : `From ${people[0].name}, setting off ${when}: ${count(both)}${kind}${usually} within ${within()} min.`,
  );
}

function setStatus(text, error = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", error);
}

function showSuggestions(names, field) {
  const box = $("suggestions");
  box.replaceChildren(
    ...names.map((name) => {
      const button = el("button", "", name);
      button.type = "button";
      button.addEventListener("click", () => {
        $(field).value = name;
        search();
      });
      return button;
    }),
  );
  box.hidden = names.length === 0;
}

// --- on the map -----------------------------------------------------------------------------

/** Where a person sets off (or goes): the middle of the stop's platforms. */
function startOf({ area }) {
  const at = area.places.filter((s) => s.typical === 0);
  const middle = (key) => at.reduce((sum, s) => sum + s[key], 0) / at.length;
  return at.length > 0 ? [middle("lat"), middle("lon")] : undefined;
}

function drawPeople() {
  for (const person of shown.people) {
    const start = startOf(person);
    if (!start) continue;
    L.circleMarker(start, { radius: 7, color: "#fff", weight: 2, fillColor: "#1c2430", fillOpacity: 1, interactive: false })
      .bindTooltip(el("span", "", person.name), { permanent: true, direction: "top", offset: [0, -6] })
      .addTo(markers);
  }
}

/** The map goes to what is within the time. */
function fit() {
  const limit = within() * 60;
  const [first, ...others] = shown.people.map(({ area }) => area.places);
  let reached = shown.people.map(startOf).filter(Boolean);
  if (others.length === 0 && reached.length > 0) {
    // Not to the few stops far out along a railway: most of the map would be empty.
    const start = L.latLng(reached[0]);
    const points = first.filter((s) => s.there <= limit).map((s) => L.latLng(s.lat, s.lon)).sort((a, b) => start.distanceTo(a) - start.distanceTo(b));
    reached = points.slice(0, Math.ceil(points.length * 0.97));
  }
  if (reached.length > 0) map.fitBounds(L.latLngBounds(reached), { padding: [30, 30], maxZoom: 15, animate: false });
}

map.on("click", ({ latlng }) => {
  if (shown) openPoint(latlng.wrap());
});

function openPoint(at) {
  const box = el("div", "dot-popup point-popup");
  const { arriveBy } = shown.query;
  const times = shown.people.map(({ area }) => timeAt(area, at.lat, at.lng));
  if (times.length === 2 && times.every(Boolean)) box.append(el("strong", "", `Both ${arriveBy ? "within" : "there in"} about ${minutes(Math.max(...times.map((t) => t.seconds)))}`));
  shown.people.forEach((person, i) => {
    const lead = shown.people.length === 2 ? `${arriveBy ? "To" : "From"} ${person.name}: ` : "";
    const time = times[i];
    if (!time) {
      box.append(el("p", "", `${lead}more than ${LONGEST} min, or too far from a stop.`));
      return;
    }
    const leave = leaveBy(time.seconds);
    if (!lead) box.append(el("strong", "", `About ${minutes(time.seconds)}${leave && `, ${leave}`}`));
    box.append(wayThere(person, time, lead && leave ? `${lead}${leave}. ` : lead));
  });
  const popup = L.popup({ maxWidth: 260 }).setLatLng(at).setContent(box).openOn(map);
  return { box, popup };
}

/**
 * "24 min to X (20 min at best, 31 min at worst), then 3 min on foot", or to be there by a time "3 min on foot to X,
 * then 24 min (...)", and a link to the journeys.
 */
function wayThere(person, { stop, walk }, lead) {
  const { arriveBy } = shown.query;
  const line = el("p", "", lead);
  if (stop.name === person.name && stop.typical === 0) {
    line.append(`${minutes(walk)} on foot${lead ? "" : ` ${arriveBy ? "to" : "from"} ${stop.name}`}.`);
    return line;
  }
  if (arriveBy) {
    const ride = minutes(stop.typical);
    line.append(`${walk >= 30 ? `${minutes(walk)} on foot to ${stop.name}, then ${ride}` : `${ride} from ${stop.name}`}${range(stop)}. `, journeysLink(person, stop.name));
    return line;
  }
  line.append(`${minutes(stop.typical)} to ${stop.name}${range(stop)}${walk >= 30 ? `, then ${minutes(walk)} on foot` : ""}. `, journeysLink(person, stop.name));
  return line;
}

/** "leave by 08:32" to be there by just one time; "" otherwise: for an hour of them there is no one answer. */
function leaveBy(seconds) {
  const { arriveBy, window, date } = shown.query;
  const text = arriveBy && window === "0" ? leaveByText(shown.at, seconds, feed.timeZone, date) : undefined;
  return text ? `leave by ${text}` : "";
}

/** How much it depends on when one sets off. */
function range(stop) {
  if (shown.query.window === "0" || stop.best === stop.worst) return "";
  const worst = stop.worst === null ? `over ${LONGEST} min` : minutes(stop.worst);
  return ` (${minutes(stop.best)} at best, ${worst} at worst)`;
}

function journeysLink(person, stop) {
  const { date, time, window, stepFree, arriveBy } = shown.query;
  const [from, to] = arriveBy ? [stop, person.name] : [person.name, stop];
  const link = el("a", "", "Journeys");
  link.href = `/?${new URLSearchParams({ from, to, date, time, window, ...(arriveBy ? { arriveBy } : {}), ...(stepFree ? { stepFree } : {}) })}`;
  return link;
}

// --- places to meet, and one stop -----------------------------------------------------------

function showPlaces() {
  const [a, b] = shown.people;
  const places = meetingPlaces(a.area, b.area, 5);
  $("places").replaceChildren(
    ...places.map(({ name, lat, lon, times }) => {
      const item = el("li");
      const button = el("button");
      button.type = "button";
      button.append(el("span", "", name), el("span", "", times.map(minutes).join(" and ")));
      button.addEventListener("click", ({ detail }) => {
        map.setView([lat, lon], Math.max(map.getZoom(), 14), { animate: false });
        const { box, popup } = openPoint(L.latLng(lat, lon));
        $("map").scrollIntoView({ block: "nearest" });
        if (detail > 0) return;
        // By keyboard: on to what the popup says and its links, and back here when it closes.
        box.tabIndex = -1;
        box.focus();
        box.addEventListener("keydown", ({ key }) => key === "Escape" && map.closePopup(popup));
        popup.on("remove", () => {
          const at = document.activeElement;
          if (at === document.body || popup.getElement()?.contains(at)) button.focus();
        });
      });
      item.append(button);
      return item;
    }),
  );
  if (places.length === 0) $("places").append(el("li", "", shown.query.arriveBy ? `Nowhere within ${LONGEST} min of both.` : `Nowhere that both reach within ${LONGEST} min.`));
}

let lookups = 0;
$("lookup").addEventListener("submit", async (event) => {
  event.preventDefault();
  const lookup = ++lookups;
  const told = $("told");
  const answer = shown;
  let names;
  try {
    names = await stopNames($("to").value);
  } catch {
    if (lookup === lookups) told.textContent = "The server can't be reached. Try again.";
    return;
  }
  if (lookup !== lookups || shown !== answer || !shown) return;
  if (names.length !== 1) {
    told.textContent = names.length === 0 ? `No stop is called "${$("to").value}".` : `Which one? ${names.join(", ")}.`;
    return;
  }
  const [name] = names;
  $("to").value = name;
  told.replaceChildren(
    ...shown.people.flatMap((person) => {
      const key = nameKey(name);
      const stop = person.area.places.filter((s) => nameKey(s.name) === key).reduce((a, b) => (a && a.there <= b.there ? a : b), undefined);
      const lead = shown.query.arriveBy ? `From ${name} to ${person.name}: ` : `From ${person.name} to ${name}: `;
      if (!stop) return [`${lead}more than ${LONGEST} min. `, journeysLink(person, name), ". "];
      const time = timeAt(person.area, stop.lat, stop.lon); // as a press on the map there says
      const leave = leaveBy(time.seconds);
      const long = `${lead}${minutes(time.seconds)}${leave && `, ${leave}`}`;
      if (nameKey(time.stop.name) !== key) return [wayThere(person, time, `${long}. `)];
      return [`${long}${range(time.stop)}. `, journeysLink(person, name), ". "];
    }),
  );
});

// --- the timetable --------------------------------------------------------------------------

function day(iso) {
  return new Date(`${iso}T00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function showFeed(info) {
  feed = info;
  $("feed").textContent = info.firstDate ? `, valid ${day(info.firstDate)} to ${day(info.lastDate)}` : "";
}

function showNotice(date) {
  const outside = feed.firstDate && (date < feed.firstDate || date > feed.lastDate);
  $("notice").hidden = !outside;
  if (outside) $("notice").textContent = `The timetable covers ${day(feed.firstDate)} to ${day(feed.lastDate)}: on ${day(date)} it has few lines or none, so this is less than one really reaches.`;
}

const feedAsked = fetch("/api/feed")
  .then((response) => (response.ok ? response.json() : undefined))
  .then((info) => {
    if (!info || feed) return;
    showFeed(info);
    defaultWhen(info.timeZone);
  })
  .catch(() => {}); // the search says what is wrong

if (params.get("from")) {
  if (setByHand.has("date") && setByHand.has("time")) search();
  else feedAsked.then(() => searched || search()); // not over a search made meanwhile
}

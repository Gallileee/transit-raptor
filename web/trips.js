// The trips searched for lately and those pinned, kept in this browser only (localStorage): a list
// of { from, to, stepFree, pinned }, pinned ones first, in the order pinned, then the latest first.
// Every function takes a list and returns a new one, so another tab's changes are read just before.

const KEY = "trips";
/** Not counting the pinned ones. */
export const MAX_RECENT = 5;

const same = (a, b) => a.from === b.from && a.to === b.to && a.stepFree === b.stepFree;
const isName = (name) => typeof name === "string" && name.trim() !== "" && name.length <= 200;

/** Pinned ones first, and no more of the others than MAX_RECENT. */
function ordered(trips) {
  return [...trips.filter((t) => t.pinned), ...trips.filter((t) => !t.pinned).slice(0, MAX_RECENT)];
}

/** What is stored, without anything that isn't a trip (an older or damaged list). */
export function readTrips(storage) {
  let stored;
  try {
    stored = JSON.parse(storage().getItem(KEY));
  } catch {
    return []; // no storage (blocked by the browser's settings), or not JSON
  }
  if (!Array.isArray(stored)) return [];
  const trips = [];
  for (const t of stored) {
    if (!isName(t?.from) || !isName(t.to)) continue;
    const trip = { from: t.from, to: t.to, stepFree: t.stepFree === true, pinned: t.pinned === true };
    if (!trips.some((other) => same(other, trip))) trips.push(trip);
  }
  return ordered(trips);
}

/** Stores the list; where the browser doesn't allow it, or is full, there is just none next time. */
export function writeTrips(storage, trips) {
  try {
    storage().setItem(KEY, JSON.stringify(trips));
  } catch {
    // The planner works without it.
  }
}

/** A trip just searched for: the latest one now. A pinned one stays in its place. */
export function remember(trips, { from, to, stepFree }) {
  const trip = { from, to, stepFree, pinned: false };
  if (trips.some((t) => t.pinned && same(t, trip))) return trips;
  return ordered([trip, ...trips.filter((t) => !same(t, trip))]);
}

export function setPinned(trips, trip, pinned) {
  const others = trips.filter((t) => !same(t, trip));
  const changed = { ...trip, pinned };
  // Pinned: below those pinned before. Not any more: the latest of the others.
  return ordered(pinned ? [...others, changed] : [changed, ...others]);
}

export function forget(trips, trip) {
  return trips.filter((t) => !same(t, trip));
}

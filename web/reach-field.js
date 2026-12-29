// The time to any point of the map: that to a stop and the walk from it, whichever stop is best.
// Plain numbers in, plain numbers out (no page, no map), so the unit tests can check it.

const METRES_PER_DEGREE = 111_320;
const TILE = 256;

/** The colours by the time it takes, near to far (plasma: lighter all the way, so it reads without seeing hues): up to `upTo` seconds. */
export const BANDS = [
  { upTo: 15 * 60, color: [84, 2, 163] },
  { upTo: 30 * 60, color: [156, 23, 158] },
  { upTo: 45 * 60, color: [204, 71, 120] },
  { upTo: 60 * 60, color: [237, 121, 83] },
  { upTo: 75 * 60, color: [253, 179, 47] },
  { upTo: 90 * 60, color: [240, 249, 33] },
];

export function bandOf(seconds) {
  const band = BANDS.findIndex(({ upTo }) => seconds <= upTo);
  return band < 0 ? BANDS.length - 1 : band;
}

/** An answer of /api/reach, ready for the questions below. */
export function prepare({ stops, walk }) {
  return { walk, places: stops.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon)) };
}

/** How long it takes to a point: `stop` is where one gets off and `walk` the seconds from there. Undefined when too far. */
export function timeAt({ places, walk }, lat, lon) {
  const perSecond = walk.metresPerMinute / 60;
  const squeeze = Math.cos((lat * Math.PI) / 180);
  let best;
  for (const stop of places) {
    const metres = Math.hypot(stop.lat - lat, (stop.lon - lon) * squeeze) * METRES_PER_DEGREE;
    const onFoot = metres / perSecond;
    if (onFoot > walk.minutes * 60) continue;
    const seconds = stop.typical + onFoot;
    if (!best || seconds < best.seconds) best = { seconds, stop, walk: onFoot };
  }
  return best;
}

/** Where a point is on the world map of a zoom level, in pixels (Web Mercator, as the map's tiles). */
function project(lat, lon, world) {
  const sin = Math.sin((lat * Math.PI) / 180);
  return [((lon + 180) / 360) * world, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world];
}

/**
 * The times of one map tile, at every `step`-th pixel and one more beyond its far edges, row by row.
 * `margin` is how many seconds short of the longest walk the nearest stop is: below 0 the point is out of
 * reach. The two are apart so that both change smoothly from point to point, for `paint` to interpolate; the times
 * go on a little beyond the longest walk for the same reason.
 */
export function tileTimes({ places, walk }, { x, y, z }, step) {
  const width = TILE / step + 2;
  const times = new Float32Array(width * width).fill(Infinity);
  const margin = new Float32Array(width * width).fill(-Infinity);
  const world = TILE * 2 ** z;
  const [left, top] = [x * TILE, y * TILE];
  const middle = Math.atan(Math.sinh(Math.PI * (1 - (2 * (top + TILE / 2)) / world)));
  const longest = walk.minutes * 60;
  for (const stop of places) {
    const [px, py] = project(stop.lat, stop.lon, world);
    // Seconds to walk a pixel, by the stop's own latitude, so that tiles agree on their edges.
    const perPixel = (Math.cos((stop.lat * Math.PI) / 180) * 360 * METRES_PER_DEGREE) / world / (walk.metresPerMinute / 60);
    const beyond = longest + 2 * step * perPixel;
    const radius = beyond / perPixel;
    const [cx, cy] = [(px - left) / step, (py - top) / step];
    const r = radius / step;
    const [x0, x1] = [Math.max(0, Math.ceil(cx - r)), Math.min(width - 1, Math.floor(cx + r))];
    const [y0, y1] = [Math.max(0, Math.ceil(cy - r)), Math.min(width - 1, Math.floor(cy + r))];
    for (let row = y0; row <= y1; row++) {
      for (let col = x0; col <= x1; col++) {
        const onFoot = Math.sqrt((col - cx) ** 2 + (row - cy) ** 2) * step * perPixel;
        if (onFoot > beyond) continue;
        const i = row * width + col;
        if (stop.typical + onFoot < times[i]) times[i] = stop.typical + onFoot;
        if (longest - onFoot > margin[i]) margin[i] = longest - onFoot;
      }
    }
  }
  return { width, times, margin };
}

/** The times until both are there: of two people, the later one's. */
export function later(a, b) {
  return { width: a.width, times: a.times.map((t, i) => Math.max(t, b.times[i])), margin: a.margin.map((m, i) => Math.min(m, b.margin[i])) };
}

const ALPHA = 165;
const EDGE = 230;

/** Colours a tile's pixels (RGBA, `size` a side): what is within `within` seconds, by band, with a line around each. */
export function paint({ width, times, margin }, step, within, pixels, size) {
  // One row and column more than drawn, to see where a band ends.
  const wide = size + 1;
  const bands = new Int8Array(wide * wide);
  for (let y = 0; y < wide; y++) {
    const row = Math.floor(y / step);
    const v = y / step - row;
    for (let x = 0; x < wide; x++) {
      const col = Math.floor(x / step);
      const u = x / step - col;
      const i = row * width + col;
      const between = (all) => (all[i] * (1 - u) + all[i + 1] * u) * (1 - v) + (all[i + width] * (1 - u) + all[i + width + 1] * u) * v;
      // Far from any stop these are infinite or not a number, and neither is within anything.
      const seconds = between(margin) >= 0 ? between(times) : Infinity;
      bands[y * wide + x] = seconds <= within ? bandOf(seconds) : -1;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = y * wide + x;
      const band = Math.max(bands[at], bands[at + 1], bands[at + wide]);
      const p = (y * size + x) * 4;
      const edge = bands[at] !== bands[at + 1] || bands[at] !== bands[at + wide];
      if (bands[at] < 0 && !edge) {
        pixels[p + 3] = 0;
        continue;
      }
      const { color } = BANDS[band];
      pixels[p] = color[0];
      pixels[p + 1] = color[1];
      pixels[p + 2] = color[2];
      pixels[p + 3] = edge ? EDGE : ALPHA;
    }
  }
}

/**
 * Where two can meet: the stops the later of them is at soonest, then those with the least time in all; each name
 * once, at its best platform. `times` are theirs, in the order asked.
 */
export function meetingPlaces(a, b, most) {
  const other = new Map(b.places.map((s) => [s.id, s.typical]));
  const best = new Map();
  const worse = (p, q) => Math.max(...p.times) - Math.max(...q.times) || p.times[0] + p.times[1] - q.times[0] - q.times[1];
  for (const { id, name, lat, lon, typical } of a.places) {
    if (!other.has(id)) continue;
    const place = { name, lat, lon, times: [typical, other.get(id)] };
    if (!best.has(name) || worse(place, best.get(name)) < 0) best.set(name, place);
  }
  return [...best.values()].sort((p, q) => worse(p, q) || p.name.localeCompare(q.name)).slice(0, most);
}

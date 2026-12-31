// Download Prague's PID timetable (GTFS) into data/pid, unless the one there is the latest.
//
// Source: https://pid.cz/o-systemu/opendata/ - regenerated every day around 04:00, about 50 MB
// zipped. Licence: CC BY 4.0 (credit: "PID / ROPID"; https://creativecommons.org/licenses/by/4.0/).
import { join } from "node:path";
import { downloadFeed } from "../dist/download.js";

const URL = "https://data.pid.cz/PID_GTFS.zip";
const target = join(import.meta.dirname, "..", "data", "pid");

console.log(`Downloading ${URL} ...`);
try {
  const result = await downloadFeed(URL, target);
  console.log(result === "new" ? `The new timetable is in ${target}` : `${target} already has the latest one`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}

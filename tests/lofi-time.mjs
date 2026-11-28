// Drives the lo-fi route with two autopilots (perfect and ordinary driver) and reports race time per section.
import { readFileSync } from "node:fs";
import { createRoad, newCar, stepCar, autopilot, STEP, DRIVERS } from "../public/lofi/sim.js";
const road = createRoad(JSON.parse(readFileSync(new URL("../public/lofi/" + (process.argv[2] || "route.json"), import.meta.url)))); // node tests/lofi-time.mjs [route-long.json]
const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
for (const [name, d] of Object.entries(DRIVERS)) {
  const c = newCar(road, 3);
  let t = 0, lastSec = 0, secStart = 0; const rows = [], hits = [];
  while (c.i < road.finish && t < 900) {
    const had = c.hit;
    stepCar(c, autopilot(c, road, 0, d), road); t += STEP;
    if (!had && c.hit) hits.push(`${road.sections[road.sec[c.i]].id}@${c.i} r=${road.rad[c.i].toFixed(0)}m`);
    if (road.sec[c.i] !== lastSec) { rows.push(`${road.sections[lastSec].id} ${(t - secStart).toFixed(0)}s`); lastSec = road.sec[c.i]; secStart = t; }
  }
  rows.push(`${road.sections[lastSec].id} ${(t - secStart).toFixed(0)}s`);
  console.log(`${name.padEnd(8)} ${c.i >= road.finish ? "finished" : "DNF"} ${fmt(t)}  avg ${(road.finish * 2 / t * 3.6).toFixed(0)} km/h | ${rows.join(" | ")}`);
  console.log(`         barrier hits: ${hits.length ? hits.join(", ") : "none"}`);
}
// reverse at the start stays on the road
const c = newCar(road, 0); for (let k = 0; k < 600; k++) stepCar(c, { down: true, steer: 0 }, road);
const along = (c.x - road.x[0]) * road.tx[0] + (c.z - road.z[0]) * road.tz[0];
console.log(`reverse at start for 5 s: ${along >= -0.01 ? "stopped at the start wall" : "FELL OFF (" + along.toFixed(1) + " m)"}`);

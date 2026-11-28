// Question splits: drive every road of every split place. Each one rejoins the main road, nobody gets stuck,
// the right answer's side road takes about as long as going straight, and a wrong side road takes clearly longer.
// usage: node tests/split-roads.mjs
import { readFileSync } from "node:fs";
import { createRoad, newCar, stepCar, autopilot, STEP, DRIVERS } from "../public/lofi/sim.js";
import { SLOTS, SPLIT, QUIZ, slotSides, slotEnd, courseBranches, branchOff, routeAt, laneNow } from "../public/lofi/course.js";
const road = createRoad(JSON.parse(readFileSync(new URL("../public/lofi/" + (process.env.ROUTE || "route.json"), import.meta.url)))); // ROUTE=route-long.json for the long route
let pass = 0, fail = 0; const check = (n, ok, x = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`); ok ? pass++ : fail++; };

// drive from 40 samples before the split to 20 after it, following road r ("L", "S", "R"); returns seconds and where it ended
function drive(x, r) {
  road.branches = courseBranches(road, [x]);
  const k = x.routes.indexOf(r), sd = r === "L" ? -1 : r === "R" ? 1 : 0, wrong = k !== x.right, i0 = x.i - 40, end = slotEnd(x.i) + 20;
  const c = newCar(road, 0); Object.assign(c, { i: i0, x: road.x[i0], z: road.z[i0], h: Math.atan2(-road.tx[i0], -road.tz[i0]), v: 30 });
  const lane = (i) => (sd ? branchOff(road, x.i, sd, wrong, i) ?? (i <= x.i + SPLIT.mouth ? sd * (road.hw[i] - 2.6) : 0) : 0);
  let t = 0, took = -2, bumps = 0;
  while (c.i < end && t < 60) {
    const inp = autopilot(c, road, lane, DRIVERS.ordinary);
    const bends = wrong && sd && c.i > x.i + SPLIT.mouth + SPLIT.rise - 4 && c.i < slotEnd(x.i) - SPLIT.mouth - SPLIT.fall + 4; // a sensible driver slows for the bends
    if (bends && c.v > 15) { inp.up = false; inp.down = c.v > 17; }
    const hit = c.hit; stepCar(c, inp, road, STEP); if (!hit && c.hit) bumps++; t += STEP;
    if (took === -2 && c.i >= x.i + QUIZ.decide) took = routeAt(road, x, c.i, c.lat);
  }
  road.branches = null;
  return { t, took, back: Math.abs(c.lat) < road.hw[c.i], bumps, done: c.i >= end };
}
for (const a of SLOTS) {
  const routes = slotSides(a).length === 2 ? ["L", "S", "R"] : ["S", "R"];
  const where = `${a < 1500 ? "bridge" : "land"} ${a}`;
  // each side road as the right answer, then as a wrong one
  for (const r of routes) {
    const right = { i: a, routes, answers: routes, right: routes.indexOf(r) }, wrongX = { i: a, routes, answers: routes, right: (routes.indexOf(r) + 1) % routes.length };
    const R = drive(right, r), W = drive(wrongX, r);
    check(`${where} ${r}: right road counted, rejoins, no crash`, R.done && R.back && R.took === routes.indexOf(r) && R.bumps === 0, `${R.t.toFixed(1)}s took ${R.took} bumps ${R.bumps}`);
    if (r !== "S") check(`${where} ${r}: wrong road counted, rejoins, takes longer`, W.done && W.back && W.took === routes.indexOf(r) && W.t - R.t >= 2.5, `right ${R.t.toFixed(1)}s, wrong ${W.t.toFixed(1)}s, bumps ${W.bumps}`);
  }
}
// with no splits open, nothing changes: a car at the edge stays on the main road
{ const c = newCar(road, 0), i0 = 1600; Object.assign(c, { i: i0, x: road.x[i0] - road.tz[i0] * 20, z: road.z[i0] + road.tx[i0] * 20, h: Math.atan2(-road.tx[i0], -road.tz[i0]), v: 10 }); stepCar(c, { up: true }, road, STEP); check("No split open: the road edge holds as before", Math.abs(c.lat) <= road.hw[c.i] - 1.1 + 1e-6, c.lat.toFixed(2)); }
// The answer counts the moment you are plainly on one road: by then every other road is at least 3 m away, whichever side or answer.
let gap = 99;
for (const a of SLOTS) { const routes = slotSides(a).length === 2 ? ["L", "S", "R"] : ["S", "R"];
  for (let right = 0; right < routes.length; right++) { const x = { i: a, routes, right };
    for (let i = a + SPLIT.mouth; i < a + QUIZ.decide + 2; i++) for (let lat = -45; lat <= 45; lat += 0.1) { const k = laneNow(road, x, i, lat); if (k < 0) continue;
      for (let j = 0; j < routes.length; j++) if (j !== k) gap = Math.min(gap, routes[j] === "S" ? Math.abs(lat) - road.hw[i] : Math.abs(lat - branchOff(road, a, routes[j] === "L" ? -1 : 1, j !== right, i)) - SPLIT.sw); } } }
check("Answers lock only once the roads are 3 m or more apart", gap >= 3, `closest other road ${gap.toFixed(2)} m`);
console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);

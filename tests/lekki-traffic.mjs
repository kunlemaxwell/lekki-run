// Times a computer driver through Lagos traffic for each race length, and checks traffic is the same for everyone.
import { readFileSync } from "node:fs";
import { createRoad, newCar, stepCar, STEP } from "../public/lofi/sim.js";
import { createTraffic, createRival } from "../public/hifi/traffic.js";
const road = createRoad(JSON.parse(readFileSync(new URL("../public/lofi/route.json", import.meta.url))));
const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const starts = { full: 3, medium: 1100, short: road.sections.find((s) => s.id === "vi").from + 20 };
let ok = true;
for (const [len, start] of Object.entries(starts)) for (const [name, skill] of [["good driver", { corner: 0.9, brake: 0.7, top: 0.97 }], ["steady driver", { corner: 0.75, brake: 0.55, top: 0.9 }]]) {
  const tr = createTraffic(road, { seed: 77 }), drive = createRival(skill), c = newCar(road, 3);
  c.i = start; c.x = road.x[start]; c.z = road.z[start]; c.h = Math.atan2(-road.tx[start], -road.tz[start]); c.lat = 0;
  let t = 0, hits = 0;
  while (c.i < road.finish && t < 1200) { stepCar(c, drive(c, road, tr, STEP, t), road); if (tr.collide(c, drive.near, drive.n) > 0) hits++; t += STEP; }
  if (c.i < road.finish) ok = false;
  console.log(`${len.padEnd(6)} ${name.padEnd(13)} ${c.i >= road.finish ? "finished" : "DNF at " + c.i} in ${fmt(t)}, bumps ${hits}`);
}
// two players with the same seed must see identical traffic at the same race time; a different seed must differ
const a = createTraffic(road, { seed: 5 }), b = createTraffic(road, { seed: 5 }), c2 = createTraffic(road, { seed: 6 }), A = [], B = [], C = [];
const na = a.around(123.4, 1000, 1400, A), nb = b.around(123.4, 1000, 1400, B), nc = c2.around(123.4, 1000, 1400, C);
const same = na === nb && A.slice(0, na).every((o, k) => o.i === B[k].i && o.lat === B[k].lat && o.v.kind === B[k].v.kind);
const differs = nc !== na || C.slice(0, nc).some((o, k) => o.i !== A[k]?.i);
console.log(`${a.count} vehicles on the route · same seed gives the same traffic: ${same ? "PASS" : "FAIL"} · another seed differs: ${differs ? "PASS" : "FAIL"}`);
// the organiser's traffic setting: off, or an exact number of cars on the race's part of the road
const off = createTraffic(road, { cars: 0 }), OUT = [];
const offOk = off.count === 0 && off.around(50, 0, road.N, OUT) === 0 && off.jams.length === 0;
const exactOk = [10, 20, 50, 300].every((n) => createTraffic(road, { cars: n, from: 1100 }).onRace === n) && createTraffic(road, { cars: 600, from: 10 }).onRace === 600;
const t50 = createTraffic(road, { cars: 50 }), n50 = t50.around(100, 8, road.N - 12, OUT);
console.log(`Traffic off: ${offOk ? "PASS" : "FAIL"} · exact numbers (10, 20, 50, 300, 600): ${exactOk ? "PASS" : "FAIL"} · 50 cars are all on the road at once: ${n50 === 50 ? "PASS" : "FAIL (" + n50 + ")"}`);
// as many cars as asked for, up to what the road holds; never two vehicles overlapping in a lane, even in a hold-up
let overlaps = 0; const full = createTraffic(road, { cars: 5000, from: 1700 });
for (let ti = 0; ti < 300; ti += 11) for (let ci = 1700; ci < road.N - 320; ci += 80) { const n = full.around(ti, ci - 35, ci + 300, OUT), it = OUT.slice(0, n);
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (it[a].v.q === it[b].v.q && Math.abs(it[a].i - it[b].i) * 2 < (it[a].v.len + it[b].v.len) / 2) overlaps++; }
console.log(`Busiest setting: ${full.onRace} cars on a short race, vehicles overlapping: ${overlaps === 0 ? "none · PASS" : overlaps + " · FAIL"}`);
if (!same || !differs || !ok || !offOk || !exactOk || n50 !== 50 || overlaps) process.exit(1);

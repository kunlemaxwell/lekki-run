// Billboards on the long route: every board of the usual route is there with the same id, side and distance from the
// road (so saved pictures stay on the same boards), and the new stretch's boards come after them.
import { readFileSync } from "node:fs";
import { createRoad, lekkiSpots } from "../public/lofi/sim.js";
const load = (f) => JSON.parse(readFileSync(new URL("../public/lofi/" + f, import.meta.url)));
const base = lekkiSpots(createRoad(load("route.json"))), long = lekkiSpots(createRoad(load("route-long.json")));
let ok = true; const check = (n, c, x = "") => { console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`); ok &&= c; };
const same = base.every((b, k) => { const l = long[k]; return l && l.id === b.id && l.side === b.side && Math.abs(l.off - b.off) < 1e-9 && l.ad === b.ad && l.bridge === b.bridge; }); // names differ on purpose: km count from the start of each road
check(`The usual route's ${base.length} boards keep their ids, sides, places and built-in ads`, same);
const extra = long.slice(base.length);
check(`The new stretch adds ${extra.length} boards of its own, after the others`, extra.length > 0 && extra.every((s) => /^p\d+$/.test(s.id)), extra.map((s) => s.id + " " + s.name).slice(0, 3).join(" | "));
process.exit(ok ? 0 : 1);

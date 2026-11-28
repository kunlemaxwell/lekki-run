// Test players for a Lekki Run room: they join, wait for the start, then drive the route through the same traffic as everyone else.
// usage: node tests/lekki-bots.mjs <base> <ROOMCODE> [how many = 3]
import { readFileSync } from "node:fs";
import WebSocket from "ws";
import { createRoad, newCar, stepCar, STEP } from "../public/lofi/sim.js";
import { createTraffic, createRival, ALL_JAMS } from "../public/hifi/traffic.js";
const [base = "http://localhost:8787", code, count = "3", onlyCar = ""] = process.argv.slice(2); // onlyCar: put every test player in one car (for load tests)
if (!code) { console.log("usage: node tests/lekki-bots.mjs <base> <ROOMCODE> [how many]"); process.exit(1); }
const load = (f) => JSON.parse(readFileSync(new URL("../public/lofi/" + f, import.meta.url)));
const BASE = load("route.json"), LONGR = load("route-long.json");
const vi = BASE.sections.find((s) => s.id === "vi"), START = { 1: vi.from + 20, 2: 1100, 3: 10, 4: 10 }, LEN = { short: 1, medium: 2, full: 3, long: 4 };
let road = createRoad(BASE);
const NAMES = ["Ada", "Bola", "Chidi", "Dayo", "Efe", "Femi", "Gbenga", "Halima", "Ife", "Jide"], CARS = ["prado", "lexus", "audi", "lambo", "suv", "pickup"];
for (let k = 0; k < +count; k++) {
  const q = new URLSearchParams({ pid: "bot-" + k + "-" + Math.random().toString(36).slice(2, 7), name: NAMES[k % NAMES.length] + (k >= NAMES.length ? k : ""), car: onlyCar || CARS[k % CARS.length], color: "#2563eb", v: "2" });
  const ws = new WebSocket(`${base.replace(/^http/, "ws")}/api/rooms/${code}/ws?${q}`); let you, raceId = -1, timer, offset = 0; const seen = new Map(), told = new Set();
  ws.on("message", (raw) => {
    const m = JSON.parse(raw); if (m.now) offset = m.now - Date.now(); if (m.t === "welcome") you = m.you;
    if (m.t === "snap" && k === 0) for (const c of m.cars) { if (c[0] !== you && !String(c[0]).startsWith("bot-") && seen.get(c[0]) !== undefined && seen.get(c[0]) !== c[5] && !told.has(c[0])) { told.add(c[0]); console.log(`SEEN a real player moving: p=${c[5]} speed=${c[4]}`); } seen.set(c[0], c[5]); }
    if (m.t !== "room") return; const r = m.room;
    if ((r.phase === "countdown" || r.phase === "racing") && r.raceId !== raceId && you in r.grid) {
      raceId = r.raceId; clearInterval(timer);
      const laps = r.managed ? LEN[r.lekki?.length] || 3 : r.raceLaps, s0 = START[laps] || 3;
      if (road.long !== (laps === 4)) road = createRoad(laps === 4 ? LONGR : BASE); // the long race has its own road
      const total = Object.keys(r.grid).length, slot = r.grid[you];
      const rows = Math.ceil(total / 3), i = s0 + (rows - 1 - Math.floor(slot / 3)) * 4, lat = ((slot % 3) - 1) * 0.55 * (road.hw[i] - 2);
      const tr = createTraffic(road, { seed: Number(r.seed) || 1 }), drive = createRival({ corner: 0.72 + k * 0.03, brake: 0.55, top: 0.88 + (k % 4) * 0.02 }), c = newCar(road, 0);
      Object.assign(c, { i, lat, x: road.x[i] - road.tz[i] * lat, z: road.z[i] + road.tx[i] * lat, h: Math.atan2(-road.tx[i], -road.tz[i]) });
      let simT = 0, done = false;
      timer = setInterval(() => {
        const rt = (Date.now() + offset - r.startAt) / 1000; if (rt < 0 || done) return;
        while (simT < rt) { stepCar(c, drive(c, road, tr, STEP, simT), road); tr.collide(c, drive.near, drive.n); simT += STEP; if (c.i >= road.finish) { done = true; ws.send(JSON.stringify({ t: "finish", time: Math.round(simT * 1000), score: 100 + k * 10 })); console.log(`${q.get("name")} finished in ${simT.toFixed(1)} s`); break; } }
        if (!done) ws.send(JSON.stringify({ t: "st", x: c.x, z: c.z, h: c.h, s: c.v, p: c.i, b: 0, y: c.y, sc: 0 }));
      }, 80);
    }
    if (r.phase === "lobby" || r.phase === "results") clearInterval(timer);
  });
  ws.on("open", () => console.log(`${q.get("name")} joined ${code}`)); ws.on("close", () => clearInterval(timer));
}

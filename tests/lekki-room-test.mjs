// Two players join one Lekki Run room: both must get the same seed and grid, see each other's car, and both appear in the results.
// usage: node tests/lekki-room-test.mjs <base>
import WebSocket from "ws";
import { readFileSync } from "node:fs";
const OWNER_KEY = process.env.OWNER_KEY || readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/ADMIN_OWNER_KEY=(\w+)/)[1]; // making a group race from the game page needs an admin link
const base = process.argv[2] || "http://localhost:8787", wsBase = base.replace(/^http/, "ws");
const results = []; const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { code, hostKey } = await (await fetch(base + "/api/rooms", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + OWNER_KEY }, body: JSON.stringify({ name: "Lekki test", laps: 3, isPublic: false }) })).json();
function player(name, car, extra = {}) {
  const q = new URLSearchParams({ pid: "lt-" + name + "-" + Math.random().toString(36).slice(2, 7), name, car, color: "#3366ff", ...extra });
  const ws = new WebSocket(`${wsBase}/api/rooms/${code}/ws?${q}`), p = { name, ws, room: null, you: null, seen: new Map() };
  ws.on("message", (raw) => { const m = JSON.parse(raw); if (m.t === "welcome") p.you = m.you; if (m.t === "room") p.room = m.room; if (m.t === "snap") for (const c of m.cars) p.seen.set(c[0], c); });
  p.send = (o) => ws.send(JSON.stringify(o)); p.open = new Promise((r) => ws.on("open", r)); return p;
}
const a = player("Ada", "lambo", { hostKey }), b = player("Bola", "suv"); await a.open; await b.open; await sleep(400);
check("Both players are in the lobby and each sees the other", a.room?.players.length === 2 && b.room?.players.length === 2);
check("New cars are accepted", a.room.players.find((p) => p.id === a.you)?.car === "lambo" && b.room.players.find((p) => p.id === b.you)?.car === "suv");
a.send({ t: "start", laps: 1 }); await sleep(500);
check("The race starts for both with the same seed, length and grid", a.room.phase === "countdown" && b.room.phase === "countdown" && a.room.seed === b.room.seed && a.room.raceLaps === 1 && a.you in b.room.grid && b.you in a.room.grid && a.room.grid[a.you] !== a.room.grid[b.you]);
for (let k = 0; k < 12; k++) { a.send({ t: "st", x: 10 + k, z: 5, h: 1, s: 20, p: 2200 + k, b: 0, y: 0, sc: 100 }); b.send({ t: "st", x: -4, z: 9 + k, h: 2, s: 15, p: 2190 + k, b: 1, y: 0, sc: 50 }); await sleep(90); }
const sa = b.seen.get(a.you), sb = a.seen.get(b.you);
check("Each player receives the other's car position, speed and points", !!sa && !!sb && sa[1] > 10 && sa[5] >= 2200 && sa[8] === 100 && sb[2] > 9 && sb[8] === 50, sa ? `Ada seen at x=${sa[1]}` : "nothing received");
const c = player("Watcher", "audi"); await c.open; await sleep(400);
check("Someone who joins after the start is let in to watch, not to race", !!c.room && !(c.you in c.room.grid) && c.room.phase !== "lobby");
await sleep(Math.max(0, a.room.startAt - Date.now()) + 300);
a.send({ t: "finish", time: 181000, score: 420 }); await sleep(300);
b.send({ t: "finish", time: 185500, score: 300, ev: { q: { know: [2, 0], team: [0, 0], values: [0, 0] }, picks: 1, haz: {}, boxes: 0 } }); await sleep(600);
const res = c.room.results || [];
check("Points decide the winner, not who got home first: Bola (2nd home, 2 questions right, 1 pick-up) beats Ada (1st home)", c.room.phase === "results" && res.length === 2 && res[0].name === "Bola" && res[0].score === 560 && res[0].place === 2 && res[1].name === "Ada" && res[1].score === 350 && res[1].place === 1 && res[0].cats?.know === 200, JSON.stringify(res.map((r) => [r.name, r.place, r.score])));
for (const p of [a, b, c]) p.ws.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);

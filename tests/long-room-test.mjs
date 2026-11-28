// The long route in a race room: only up-to-date game pages (v=2) get a place on the grid, the room says "long", and the
// run is saved as long. usage: node tests/long-room-test.mjs [base] [ownerKey]
import WebSocket from "ws";
import { readFileSync } from "node:fs";
const base = process.argv[2] || "http://localhost:8787", wsBase = base.replace(/^http/, "ws");
const OWNER = process.argv[3] || readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/ADMIN_OWNER_KEY=(\w+)/)[1];
const results = []; const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (m, p, b) => { const r = await fetch(`${base}/api/admin/${p}`, { method: m, headers: { authorization: "Bearer " + OWNER, "content-type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
const cr = await api("POST", "races", { name: "Long room test", cap: 4, questionMode: "random", questionCount: 12, settings: { length: "long" } });
const code = cr.race?.code;
check("Long race is created", cr.status === 200 && cr.race.settings.length === "long");
function player(name, v) {
  const q = new URLSearchParams({ pid: "lr-" + name + "-" + Math.random().toString(36).slice(2, 7), name, car: "suv", color: "#3366ff" }); if (v) q.set("v", v);
  const ws = new WebSocket(`${wsBase}/api/rooms/${code}/ws?${q}`), p = { name, ws, room: null };
  ws.on("message", (raw) => { const m = JSON.parse(raw); if (m.t === "welcome") p.you = m.you; if (m.t === "room") p.room = m.room; });
  p.send = (o) => ws.send(JSON.stringify(o)); p.open = new Promise((r) => ws.on("open", r)); return p;
}
const a = player("Ada", "2"), old = player("Old page"); await a.open; await old.open; await sleep(400);
check("The room tells the game it is the long route", a.room?.lekki?.length === "long");
await api("POST", `races/${code}/start`); await sleep(500);
check("An up-to-date page gets a place on the grid", a.you in (a.room?.grid || {}));
check("A page opened before the long route existed only watches", !(old.you in (a.room?.grid || {})), JSON.stringify(a.room?.grid));
await sleep(Math.max(0, a.room.startAt - Date.now()) + 300);
a.send({ t: "finish", time: 640000, score: 0 }); await sleep(800);
check("The race ends when its only driver finishes", a.room.phase === "results", a.room.phase);
const runs = await api("GET", "runs?code=" + code);
check("Race history saves it as the long route", runs.runs?.[0]?.length === "long", runs.runs?.[0]?.length);
for (const r of runs.runs || []) await api("DELETE", "runs/" + r.id);
await api("DELETE", "races/" + code); a.ws.close(); old.ws.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);

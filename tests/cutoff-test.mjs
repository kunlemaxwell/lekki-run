// Time limit: an admin race with a 1-minute limit ends by itself; whoever is still driving is scored where they stopped,
// and reaching each new part of the route first earns speed points. usage: node tests/cutoff-test.mjs [base] [ownerKey]  (takes about 75 s)
import WebSocket from "ws";
import { readFileSync } from "node:fs";
const base = process.argv[2] || "http://localhost:8787", wsBase = base.replace(/^http/, "ws");
const OWNER = process.argv[3] || readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/ADMIN_OWNER_KEY=(\w+)/)[1];
const results = []; const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (m, p, b) => { const r = await fetch(`${base}/api/admin/${p}`, { method: m, headers: { authorization: "Bearer " + OWNER, "content-type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
const cr = await api("POST", "races", { name: "Cutoff test", cap: 4, questionMode: "random", questionCount: 3, settings: { length: "short", cutoffMin: 1 } });
const code = cr.race?.code;
check("Race with a 1-minute limit is created", cr.status === 200 && cr.race.settings.cutoffMin === 1);
function player(name) {
  const q = new URLSearchParams({ pid: "ct-" + name + "-" + Math.random().toString(36).slice(2, 7), name, car: "suv", color: "#3366ff" });
  const ws = new WebSocket(`${wsBase}/api/rooms/${code}/ws?${q}`), p = { name, ws, room: null };
  ws.on("message", (raw) => { const m = JSON.parse(raw); if (m.t === "welcome") p.you = m.you; if (m.t === "room") p.room = m.room; });
  p.send = (o) => ws.send(JSON.stringify(o)); p.open = new Promise((r) => ws.on("open", r)); return p;
}
const a = player("Ada"), b = player("Bola"); await a.open; await b.open; await sleep(400);
await api("POST", `races/${code}/start`); await sleep(500);
check("Room tells players when the race will end", a.room?.cutoff === 60000 || a.room?.endAt > 0, JSON.stringify({ cutoff: a.room?.cutoff, endAt: a.room?.endAt }));
await sleep(Math.max(0, a.room.startAt - Date.now()) + 300);
a.send({ t: "cp", k: 1 }); await sleep(100); b.send({ t: "cp", k: 1 }); // Ada reaches the next part of the route first
for (let k = 0; k < 5; k++) { a.send({ t: "st", x: 1, z: 1, h: 0, s: 20, p: 300, b: 0, y: 0, sc: 0, ts: Date.now(), fr: 0.5 }); b.send({ t: "st", x: 1, z: 1, h: 0, s: 20, p: 200, b: 0, y: 0, sc: 0, ts: Date.now(), fr: 0.25 }); await sleep(100); }
a.send({ t: "finish", time: 30000, score: 0 }); await sleep(400);
check("One finisher does not end the race early when there is a time limit", a.room.phase === "racing");
const until = a.room.endAt + 4000; while (a.room.phase !== "results" && Date.now() < until) await sleep(500);
const res = a.room.results || [];
check("The race ends by itself when the time is up", a.room.phase === "results" && a.room.endedBy === "time", a.room.endedBy);
const A = res.find((r) => r.name === "Ada"), B = res.find((r) => r.name === "Bola");
check("Ada finished: 200 for 1st + 20 for being first to the next part + 150 clean", A?.score === 370 && A.cats.speed === 220, JSON.stringify(A));
check("Bola still on the road: scored by how far they got (40 × 25% = 10) + 14 for 2nd to the next part + 150 clean", B?.place === 0 && B.cats.speed === 24 && B.score === 174, JSON.stringify(B));
const runs = await api("GET", "runs?code=" + code);
check("History records it ended on time", runs.runs?.[0]?.ended_by === "time" && runs.runs[0].cutoff_min === 1);
for (const r of runs.runs || []) await api("DELETE", "runs/" + r.id);
await api("DELETE", "races/" + code); a.ws.close(); b.ws.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);

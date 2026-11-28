// Join timer and questions in an admin race: Start race begins the join timer, Cancel stops it, and when it runs out the race starts by itself.
// usage: node tests/join-timer-test.mjs <base> [ownerKey]   (takes a little over a minute)
import WebSocket from "ws";
import { readFileSync } from "node:fs";
const base = process.argv[2] || "http://localhost:8787", wsBase = base.replace(/^http/, "ws");
const OWNER = process.argv[3] || readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/ADMIN_OWNER_KEY=(\w+)/)[1];
let pass = 0, fail = 0; const check = (n, ok, x = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`); ok ? pass++ : fail++; };
const api = async (method, path, body) => { const r = await fetch(`${base}/api/admin/${path}`, { method, headers: { authorization: "Bearer " + OWNER, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!(await api("GET", "questions")).questions?.length) await api("POST", "questions/seed");
const made = await api("POST", "races", { name: "Join timer test", cap: 4, questionMode: "random", questionCount: 6, settings: { length: "short", joinMinutes: 1 } });
const code = made.race?.code; check("Race made with a 1-minute join timer", !!code && made.race.settings.joinMinutes === 1);
let room = null; const ws = new WebSocket(`${wsBase}/api/rooms/${code}/ws?pid=jt-${Date.now()}&name=Timer%20Bot&car=audi&color=%23ff0000`);
ws.on("message", (d) => { const m = JSON.parse(d); if (m.t === "room") room = m.room; });
await new Promise((r) => ws.on("open", r)); await sleep(600);
try {
  check("Room sends the race's questions to the game", room?.questions?.length === 6 && room.questions.every((q) => q.q && q.a && q.wrong.length));
  const st = await api("POST", `races/${code}/start`);
  await sleep(500);
  check("Start race begins the join timer, race not started yet", st.autoAt > Date.now() + 50000 && room?.phase === "lobby" && room.autoAt === st.autoAt);
  const ad = await api("GET", "races/" + code);
  check("Admin sees the timer", ad.status?.autoAt === st.autoAt);
  const c = await api("POST", `races/${code}/cancel`); await sleep(400);
  check("Cancel timer stops it", c.ok && room?.autoAt === 0 && room.phase === "lobby");
  const st2 = await api("POST", `races/${code}/start`); await sleep(300);
  check("Start again restarts the timer", st2.autoAt > 0 && room?.autoAt === st2.autoAt);
  const late = new WebSocket(`${wsBase}/api/rooms/${code}/ws?pid=jt2-${Date.now()}&name=Late%20Bot&car=prado&color=%2300ff00`); await new Promise((r) => late.on("open", r)); await sleep(500);
  check("Someone can still join while the timer runs", room?.players?.length === 2);
  const wait = st2.autoAt - Date.now() + 1500; console.log(`   waiting ${Math.round(wait / 1000)} s for the timer…`); await sleep(wait);
  check("Timer ran out: the race started by itself with both players", (room?.phase === "countdown" || room?.phase === "racing") && Object.keys(room.grid).length === 2 && !room.autoAt);
  late.close();
} finally { ws.close(); await api("DELETE", "races/" + code); }
console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);

// Pause and race time limits: node tests/pause-test.mjs [baseUrl] [ownerKey]
// In a race from a game link, one player pauses for everyone and only they can carry on; the pause is left out of race
// times but never pushes the end past the race's time limit (8, 8, 12 or 18 minutes by length). Admin races can't be paused.
import WebSocket from "ws";
import { readFileSync } from "node:fs";

const base = process.argv[2] || "http://localhost:8787";
const OWNER = process.argv[3] || process.env.OWNER_KEY || readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/ADMIN_OWNER_KEY=(\w+)/)[1];
const wsBase = base.replace(/^http/, "ws");
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (path, body, key) => { const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) }, body: JSON.stringify(body) }); let d = {}; try { d = await r.json(); } catch {} return { status: r.status, ...d }; };
function join(code, name, hostKey) {
  const q = new URLSearchParams({ pid: "pt-" + name + "-" + Math.random().toString(36).slice(2, 7), name, car: "audi", color: "#3366ff", v: "2" }); if (hostKey) q.set("hostKey", hostKey);
  const ws = new WebSocket(`${wsBase}/api/rooms/${code}/ws?${q}`), bot = { ws, room: null, id: null };
  ws.on("message", (d) => { const m = JSON.parse(d); if (m.t === "room") { bot.room = m.room; if (m.you) bot.id = m.you; } if (m.t === "welcome" || m.t === "hello") bot.id = m.id || m.you || bot.id; });
  return new Promise((res) => { ws.on("open", () => res(bot)); ws.on("error", () => res(bot)); });
}
async function waitFor(fn, ms = 6000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return false; }
const send = (b, m) => b.ws.send(JSON.stringify(m));

// ── a race from a game link ──
const owner = "pause-owner-" + Math.random().toString(36).slice(2, 12);
const l = await post("/api/rooms", { owner, cap: 2, laps: 1 });
check("Made a game link", !!l.code, l.error || "");
const a = await join(l.code, "Ada", l.hostKey), b = await join(l.code, "Bola");
await waitFor(() => a.room?.players?.length === 2 && b.room);
send(a, { t: "start", laps: 1 });
check("Race starts", await waitFor(() => a.room?.phase === "racing", 9000));
const r0 = a.room, limit = (r0.hardEnd - r0.startAt) / 60000;
check("A short race ends after 8 minutes at most", Math.abs(limit - 8) < 0.05, `${limit.toFixed(2)} min`);
const ids = r0.players.map((p) => p.id), aId = r0.players.find((p) => p.name === "Ada")?.id, bId = r0.players.find((p) => p.name === "Bola")?.id;
send(a, { t: "pause", on: true });
check("A player pauses the race for everyone", await waitFor(() => a.room?.pausedBy === aId && b.room?.pausedBy === aId), `paused by ${b.room?.pausedName}`);
send(b, { t: "pause", on: true }); await sleep(400);
check("…another player can't pause over it", b.room.pausedBy === aId);
send(b, { t: "pause", on: false }); await sleep(400);
check("…and can't carry on for them", b.room.pausedBy === aId);
await sleep(1500);
const startBefore = r0.startAt;
send(a, { t: "pause", on: false });
check("The player who paused carries on", await waitFor(() => a.room?.pausedBy === null && b.room?.pausedBy === null));
const shift = a.room.startAt - startBefore;
check("Race times leave the pause out", shift >= 1500 && shift < 6000, `${shift} ms`);
check("The pause doesn't move the time limit", a.room.hardEnd === r0.hardEnd && a.room.endAt <= a.room.hardEnd);
// whoever paused leaves: the race carries on
send(b, { t: "pause", on: true });
await waitFor(() => a.room?.pausedBy === bId);
b.ws.close();
check("If the player who paused leaves, the race carries on", await waitFor(() => a.room?.pausedBy === null));
a.ws.close();

// ── an admin race ──
await fetch(`${base}/api/admin/questions/seed`, { method: "POST", headers: { authorization: "Bearer " + OWNER } }); // a new copy starts with an empty bank (adds nothing if it has the starters)
const cr = await (await fetch(`${base}/api/admin/races`, { method: "POST", headers: { authorization: "Bearer " + OWNER, "content-type": "application/json" }, body: JSON.stringify({ name: "Pause test race", cap: 2, laps: 1, questionMode: "random", questionCount: 3, settings: { length: "short" } }) })).json();
const code = cr.race?.code;
const det = await (await fetch(`${base}/api/admin/races/${code}`, { headers: { authorization: "Bearer " + OWNER } })).json();
const h = await join(code, "Host", det.hostKey), d = await join(code, "Dayo");
await waitFor(() => h.room && d.room);
await fetch(`${base}/api/admin/races/${code}/start`, { method: "POST", headers: { authorization: "Bearer " + OWNER } });
const started = await waitFor(() => d.room?.phase === "racing", 9000);
check("Admin race starts", started);
const al = (d.room.hardEnd - d.room.startAt) / 60000;
check("An admin race without its own limit ends after the limit for its length", Math.abs(al - 8) < 0.05, `${al.toFixed(2)} min`);
send(d, { t: "pause", on: true }); await sleep(600);
check("Admin races can't be paused", !d.room.pausedBy);
h.ws.close(); d.ws.close();
await fetch(`${base}/api/admin/races/${code}`, { method: "DELETE", headers: { authorization: "Bearer " + OWNER } });

console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);

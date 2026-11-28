// Live music controls from the admin site: node tests/dj-test.mjs [baseUrl] [ownerKey]
// Makes a race, connects two players, sends each command and checks both get it; also an admin race refuses Start from
// the game page. Removes the race at the end.
import WebSocket from "ws";
import { readFileSync } from "node:fs";

const base = process.argv[2] || "http://localhost:8787";
const OWNER = process.argv[3] || readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/ADMIN_OWNER_KEY=(\w+)/)[1];
const wsBase = base.replace(/^http/, "ws");
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, path, body) {
  const r = await fetch(`${base}/api/admin/${path}`, { method, headers: { authorization: "Bearer " + OWNER, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  let d = {}; try { d = await r.json(); } catch {}
  return { status: r.status, ...d };
}
function join(code, name, extra = {}) {
  const q = new URLSearchParams({ pid: "dj-" + name + "-" + Math.random().toString(36).slice(2, 7), name, car: "audi", color: "#3366ff", v: "2", ...extra });
  const ws = new WebSocket(`${wsBase}/api/rooms/${code}/ws?${q}`);
  const bot = { ws, room: null };
  ws.on("message", (d) => { const m = JSON.parse(d); if (m.t === "room") bot.room = m.room; });
  return new Promise((res) => { ws.on("open", () => res(bot)); ws.on("error", () => res(null)); });
}
async function waitFor(fn, ms = 6000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return false; }

const made = await api("POST", "races", { name: "DJ test", cap: 10, questionMode: "random", questionCount: 3, settings: { length: "short", music: 60 } });
const code = made.race?.code;
check("Race made", made.status === 200 && !!code);
const rd = await api("GET", "races/" + code);
const a = await join(code, "Ada"), b = await join(code, "Bola", { hostKey: rd.hostKey });
check("Two players in", !!a && !!b && (await waitFor(() => a.room && b.room)));

const both = (fn) => waitFor(() => a.room?.dj && b.room?.dj && fn(a.room.dj) && fn(b.room.dj));
const { songs } = await api("GET", "songs");
let r = await api("POST", `races/${code}/music`, { act: "pause" });
check("Pause reaches both players", r.status === 200 && (await both((d) => d.paused === true && d.act === "pause")));
r = await api("POST", `races/${code}/music`, { act: "resume" });
check("Resume reaches both", r.status === 200 && (await both((d) => d.paused === false && d.act === "resume")));
r = await api("POST", `races/${code}/music`, { act: "vol", vol: 35 });
check("Volume reaches both", r.status === 200 && (await both((d) => d.vol === 35)));
r = await api("POST", `races/${code}/music`, { act: "vol", vol: 250 });
check("Volume is kept to 0–100", r.status === 200 && r.dj.vol === 100);
const n0 = r.dj.n;
r = await api("POST", `races/${code}/music`, { act: "next" });
check("Next song reaches both (a new command number)", r.status === 200 && (await both((d) => d.act === "next" && d.n === n0 + 1)));
if (songs.length) {
  r = await api("POST", `races/${code}/music`, { act: "play", songId: songs[0].id });
  check("Play a song now reaches both, with its name", r.status === 200 && (await both((d) => d.act === "play" && d.songId === songs[0].id && d.name === songs[0].name)));
} else console.log("(no songs in the library: play-now skipped)");
r = await api("POST", `races/${code}/music`, { act: "play", songId: "nope" });
check("A song not in the library is refused", r.status === 400);
r = await api("POST", `races/${code}/music`, { act: "dance" });
check("An unknown command is refused", r.status === 400);

// a late joiner sees the current state
await api("POST", `races/${code}/music`, { act: "pause" });
const c = await join(code, "Chidi");
check("Someone joining later gets the current pause and volume", await waitFor(() => c?.room?.dj?.paused === true && c.room.dj.vol === 100));

// Start from the game page is ignored in an admin race, even for the host
b.ws.send(JSON.stringify({ t: "start", laps: 1 }));
await sleep(1200);
check("Host can't start an admin race from the game page", a.room.phase === "lobby");

// back to the lobby: volume and pause go back to the race setting
await api("POST", `races/${code}/start`); await waitFor(() => a.room.phase !== "lobby", 8000);
await api("POST", `races/${code}/end`); await waitFor(() => a.room.phase === "results", 8000);
await api("POST", `races/${code}/lobby`);
check("Back to lobby resets pause and volume", await both((d) => d.paused === false && d.vol === null && d.act === "reset"));

for (const x of [a, b, c]) x?.ws.close();
await api("DELETE", "races/" + code);
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);

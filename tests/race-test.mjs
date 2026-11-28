// End-to-end multiplayer test: node tests/race-test.mjs [baseUrl]
// Creates a room, joins 3 bot players, the host starts a race, everyone finishes,
// a late joiner spectates, the host disconnects mid-race, and an unknown code returns 404.
import WebSocket from "ws";
import { readFileSync } from "node:fs";
const OWNER_KEY = process.env.OWNER_KEY || readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/ADMIN_OWNER_KEY=(\w+)/)[1]; // making a group race from the game page needs an admin link

const base = process.argv[2] || "http://localhost:8787";
const isPublic = process.argv.includes("--public"); // keep test rooms out of the real lobby unless asked
const wsBase = base.replace(/^http/, "ws");
const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function join(code, name, opts = {}) {
  const q = new URLSearchParams({ pid: "bot-" + name + "-" + Math.random().toString(36).slice(2, 7), name, car: "prado", color: "#3366ff", ...opts });
  const ws = new WebSocket(`${wsBase}/api/rooms/${code}/ws?${q}`);
  const bot = { ws, name, room: null, snaps: 0, you: null, fx: [], hits: [] };
  ws.on("message", (d) => {
    const m = JSON.parse(d);
    if (m.t === "welcome") bot.you = m.you;
    if (m.t === "room") bot.room = m.room;
    if (m.t === "snap") bot.snaps++;
    if (m.t === "fx") bot.fx.push(m);
    if (m.t === "fxhit") bot.hits.push(m);
  });
  return new Promise((res, rej) => {
    ws.on("open", () => res(bot));
    ws.on("error", rej);
    ws.on("unexpected-response", (_, r) => rej(new Error("HTTP " + r.statusCode)));
  });
}
const send = (bot, m) => bot.ws.send(JSON.stringify(m));
async function waitFor(fn, ms = 8000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (fn()) return true;
    await sleep(50);
  }
  return false;
}

// 1. Create a public room
const cr = await fetch(`${base}/api/rooms`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: "Bearer " + OWNER_KEY },
  body: JSON.stringify({ name: "Test Grand Prix", laps: 2, isPublic }),
});
const { code, hostKey } = await cr.json();
check("create room", cr.ok && /^[A-Z0-9]{5}$/.test(code), code);

// 2. Room info + public list
const info = await (await fetch(`${base}/api/rooms/${code}`)).json();
check("room info", info.name === "Test Grand Prix" && info.laps === 2);

const host = await join(code, "Host", { hostKey });
const a = await join(code, "Ada");
const b = await join(code, "Bola");
await waitFor(() => host.room?.players.length === 3 && b.room?.players.length === 3);
check("3 players see each other", host.room.players.length === 3 && a.room.players.length === 3);
check("host is the creator", host.room.hostId === host.you);

const list = await (await fetch(`${base}/api/rooms`)).json();
const listed = list.rooms.find((r) => r.code === code);
if (isPublic) check("room appears in public list", !!listed && listed.players === 3, JSON.stringify(listed));
else check("private room stays out of public list", !listed);

// 2b. Race settings and question bank (host only, cleaned by the server)
send(a, { t: "settings", settings: { every: 350 } });
await sleep(300);
check("non-host settings ignored", host.room.settings.every === 1000, JSON.stringify(host.room.settings));
send(host, { t: "settings", settings: { every: 500, curve: false, lights: true, items: true }, laps: 2, questions: [
  { q: "What is the capital of <b>Ghana</b>?", a: "Accra", wrong: ["Kumasi", ""] },
  { q: "No wrong answers", a: "x", wrong: [] },
] });
await waitFor(() => a.room.settings.every === 500);
check("host settings reach everyone", a.room.settings.every === 500 && a.room.settings.curve === false);
check("questions cleaned (tags stripped, incomplete dropped)", a.room.questions.length === 1 && a.room.questions[0].q === "What is the capital of bGhana/b?" && a.room.questions[0].wrong.length === 1, JSON.stringify(a.room.questions));
const seed0 = a.room.seed;

// 3. A non-host cannot start
send(a, { t: "start" });
await sleep(400);
check("non-host start ignored", a.room.phase === "lobby");

// 4. Host starts → countdown → racing
send(host, { t: "start", laps: 2 });
await waitFor(() => a.room.phase === "countdown");
check("countdown begins for everyone", a.room.phase === "countdown" && b.room.phase === "countdown");
check("all 3 on the grid", Object.keys(a.room.grid).length === 3);
check("new course seed for the race", Number.isInteger(a.room.seed) && a.room.seed !== seed0);
const drive = setInterval(() => {
  for (const [i, bot] of [host, a, b].entries())
    if (bot.ws.readyState === 1) send(bot, { t: "st", x: i, z: Date.now() % 100, h: 0, s: 30, p: 1, b: 0 });
}, 50);
await waitFor(() => a.room.phase === "racing", 7000);
check("race starts after countdown", a.room.phase === "racing");
const before = a.snaps;
await sleep(1000);
check("position snapshots stream (~15/s)", a.snaps - before >= 10, `${a.snaps - before} in 1 s`);

// 4b. Items: a throws a bug report at b, b reports the hit, everyone hears about it
send(a, { t: "fx", k: "report", p0: 10, lat0: 2, target: b.you });
await waitFor(() => b.fx.length > 0);
const thrown = b.fx[0];
check("thrown item relayed with id and owner", thrown?.k === "report" && thrown.owner === a.you && !!thrown.id && Number.isFinite(thrown.at), JSON.stringify(thrown));
send(b, { t: "hit", id: thrown?.id });
await waitFor(() => a.hits.length > 0);
check("hit relayed to the thrower", a.hits[0]?.id === thrown?.id && a.hits[0].by === b.you && a.hits[0].owner === a.you);
send(b, { t: "hit", id: thrown?.id });
await sleep(300);
check("an item can only hit once", a.hits.length === 1);

// 5. Late joiner spectates
const late = await join(code, "Late");
await waitFor(() => late.room);
check("late joiner sees race but is not on grid", late.room.phase === "racing" && !(late.you in late.room.grid));

// 6. Host disconnects mid-race → host passes to next player
host.ws.close();
await waitFor(() => a.room.players.length === 3 && a.room.hostId !== host.you);
check("host leaving hands host to someone else", a.room.hostId === a.you, a.room.hostId);

// 7. Remaining racers finish → results
send(a, { t: "finish", time: 61000, score: 240 });
await sleep(400); // the server times the finish, so send them in order
send(b, { t: "finish", time: 63500, score: 410 });
await waitFor(() => a.room.phase === "results");
clearInterval(drive);
check("results after everyone finishes", a.room.phase === "results");
check("results order", a.room.results[0]?.name === "Ada" && a.room.results[1]?.name === "Bola", JSON.stringify(a.room.results.map((r) => r.name)));
check("server scores the results (200 + 150 clean for 1st, 150 + 150 for 2nd)", a.room.results[0]?.score === 350 && a.room.results[1]?.score === 300, JSON.stringify(a.room.results.map((r) => r.score)));

// 8. New host sends everyone back to lobby
send(a, { t: "lobby" });
await waitFor(() => b.room.phase === "lobby");
check("back to lobby", b.room.phase === "lobby");

// 9. Unknown room
const nf = await fetch(`${base}/api/rooms/ZZZZZ`);
check("unknown room returns 404", nf.status === 404);
let rejected = false;
try { await join("ZZZZZ", "Ghost"); } catch { rejected = true; }
check("joining unknown room is refused", rejected);

for (const bot of [a, b, late]) bot.ws.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);

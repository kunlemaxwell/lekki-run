// Billboard templates, trivia topics and group links: node tests/links-test.mjs [baseUrl] [ownerKey]
// Saves a template, makes it a topic with questions, puts it up, checks solo games can pick it; makes a group link from
// the game page (player cap, one link per person, changing it, only its maker can), checks the cap is kept in the lobby,
// that a race start is charged to the day's limit and refused once the limit is reached. Puts everything back.
// Local only: it pushes the day's count over the lowest limit.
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
const post = async (path, body) => { const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); let d = {}; try { d = await r.json(); } catch {} return { status: r.status, ...d }; };
function join(code, name, hostKey) {
  const q = new URLSearchParams({ pid: "lt-" + name + "-" + Math.random().toString(36).slice(2, 7), name, car: "audi", color: "#3366ff", v: "2" }); if (hostKey) q.set("hostKey", hostKey);
  const ws = new WebSocket(`${wsBase}/api/rooms/${code}/ws?${q}`), bot = { ws, room: null, notice: null, ok: false };
  ws.on("message", (d) => { const m = JSON.parse(d); if (m.t === "room") bot.room = m.room; if (m.t === "notice") bot.notice = m.text; });
  return new Promise((res) => { ws.on("open", () => { bot.ok = true; res(bot); }); ws.on("error", () => res(bot)); ws.on("unexpected-response", () => res(bot)); });
}
async function waitFor(fn, ms = 5000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return false; }

// ── templates ──
const before = await api("GET", "placements");
const t0 = await api("GET", "templates");
check("Templates list answers", t0.status === 200 && Array.isArray(t0.templates), `${t0.templates?.length} templates, group links up to ${t0.groupMax}`);
const saved = await api("POST", "templates", { name: "  Test conference  ", fromCurrent: true });
check("Save the boards as a template (name trimmed)", saved.template?.name === "Test conference");
check("A template needs a name", (await api("POST", "templates", { name: " " })).status === 400);
const tid = saved.template.id;
let r = await api("PATCH", "templates/" + tid, { name: "Test conference", topic: true, data: { lekki: { l60: "/packs/test/1.webp", l165: "/packs/test/2.webp", nope: "/packs/x/1.webp" } },
  questions: [{ q: "Capital of Ghana?", a: "Accra", wrong: ["Kumasi", "Tamale", "Cape Coast"] }, { q: "bad", a: "" }] });
check("Make it a topic with questions (bad ones dropped, at most 2 wrong answers)", r.template?.topic && r.template.questions.length === 1 && r.template.questions[0].wrong.length === 2);
check("Board spots are checked", r.template.boards === 2);
const ap = await api("POST", `templates/${tid}/apply`);
check("Put a template up: its pictures go on the boards", ap.ok && ap.placements.l60 === "/packs/test/1.webp");
check("The template shows as the one on the boards", (await api("GET", "templates")).active === tid);
const st = await (await fetch(base + "/api/start?topic=" + tid)).json();
check("A solo game can ask for that topic: its questions and boards", st.topic?.id === tid && st.topic.questions.length === 1 && st.billboards?.lekki?.l60?.url === "/packs/test/1.webp");
check("The game is told which topics there are", st.topics.some((t) => t.id === tid));
const none = await (await fetch(base + "/api/topic/none")).json();
check("No trivia: no topic", none.topic === null);
const pick = await (await fetch(base + "/api/topic/" + tid)).json();
check("Switching topic in the menu gets its questions and boards", pick.topic?.questions?.length === 1 && pick.billboards.lekki.l165?.url === "/packs/test/2.webp");
check("The game is told the group link size", st.edition?.groupMax >= 2);

// ── group links ──
const owner = "test-owner-" + Math.random().toString(36).slice(2, 12);
const l1 = await post("/api/rooms", { owner, cap: 99, laps: 1, topic: tid });
check("A player can make a group link from the game page", !!l1.code && !!l1.hostKey, l1.error || "");
check("The link's players are kept to the most allowed", l1.cap === st.edition.groupMax, `cap ${l1.cap}`);
check("…with the topic chosen", l1.topic?.id === tid);
const l2 = await post("/api/rooms", { owner, cap: 2, laps: 1 });
check("One link per person: making another opens the same one", l2.code === l1.code && l2.existing === true);
check("A link needs a browser id", (await post("/api/rooms", { cap: 2 })).status === 400);
const linkStart = await (await fetch(base + "/api/start?room=" + l1.code)).json();
check("Opening the link gets the topic's boards", linkStart.billboards?.lekki?.l60?.url === "/packs/test/1.webp");
r = await post(`/api/rooms/${l1.code}/settings`, { hostKey: "wrong", cap: 2 });
check("Only the link's maker can change it", r.status === 403);
r = await post(`/api/rooms/${l1.code}/settings`, { hostKey: l1.hostKey, cap: 2, topic: "none" });
check("The maker changes players and trivia on the same link", r.ok && r.cap === 2 && r.noQuiz === true);
const a = await join(l1.code, "Ada", l1.hostKey), b = await join(l1.code, "Bola");
await waitFor(() => a.room && b.room && a.room.players.length === 2);
const c = await join(l1.code, "Chidi");
check("The lobby keeps to the link's players", a.ok && b.ok && !c.ok);
check("Everyone sees no trivia and the player count", a.room?.noQuiz === true && a.room?.cap === 2 && a.room?.link === true);
const u0 = (await api("GET", "usage")).today.n;
a.ws.send(JSON.stringify({ t: "start", laps: 1 }));
check("The host starts the race", await waitFor(() => a.room?.phase === "countdown" || a.room?.phase === "racing"));
const u1 = (await api("GET", "usage")).today.n;
check("Starting a race charges what it will cost to today's count", u1 - u0 >= 2 * 240 * (1000 / 60) / 20, `+${u1 - u0}`);
// back to the lobby (host), then fill the day's limit: the next start is refused with a notice
a.ws.send(JSON.stringify({ t: "lobby" }));
await waitFor(() => a.room?.phase === "lobby", 4000);
const old = (await api("GET", "usage")).limit;
await api("PUT", "usage", { limit: 500 });
const need = Math.max(0, 520 - (await api("GET", "usage")).today.n);
for (let k = 0; k < need; k += 25) await Promise.all(Array.from({ length: Math.min(25, need - k) }, () => fetch(base + "/api/categories").then((x) => x.arrayBuffer())));
await sleep(400);
a.notice = null; a.ws.send(JSON.stringify({ t: "start", laps: 1 }));
check("Once the day's limit is reached a group race doesn't start, and players are told why", await waitFor(() => !!a.notice) && a.room.phase === "lobby", a.notice?.slice(0, 60));
const owner2 = "test-owner-" + Math.random().toString(36).slice(2, 12);
const l3 = await post("/api/rooms", { owner: owner2, cap: 2 });
check("…and no new group links are made", l3.status === 429);
const s2 = await (await fetch(base + "/api/start")).json();
check("The game page is told the limit is reached", s2.over === true && s2.media === false);
await api("PUT", "usage", { limit: old });
check("Limit put back", (await api("GET", "usage")).limit === old);
for (const x of [a, b, c]) try { x.ws.close(); } catch {}

// put the boards back and remove the test template
await api("PUT", "placements/lekki", { placements: before.placements?.lekki || {} });
check("Template deleted", (await api("DELETE", "templates/" + tid)).ok === true);
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);

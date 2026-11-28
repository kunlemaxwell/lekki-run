// Admin site API test: node tests/admin-test.mjs [baseUrl] [ownerKey]
// Locally the owner key comes from .dev.vars. Creates test data and removes it again at the end.
import WebSocket from "ws";
import { readFileSync } from "node:fs";

const base = process.argv[2] || "http://localhost:8787";
const OWNER = process.argv[3] || readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/ADMIN_OWNER_KEY=(\w+)/)[1];
const wsBase = base.replace(/^http/, "ws");
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, path, body, key = OWNER) {
  const r = await fetch(`${base}/api/admin/${path}`, { method, headers: { authorization: "Bearer " + key, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  let d = {}; try { d = await r.json(); } catch {}
  return { status: r.status, ...d };
}
function join(code, name, extra = {}) {
  const q = new URLSearchParams({ pid: "t-" + name + "-" + Math.random().toString(36).slice(2, 7), name, car: "audi", color: "#3366ff", ...extra });
  const ws = new WebSocket(`${wsBase}/api/rooms/${code}/ws?${q}`);
  const bot = { ws, name, room: null, closed: null };
  ws.on("message", (d) => { const m = JSON.parse(d); if (m.t === "room") bot.room = m.room; });
  ws.on("close", (c) => (bot.closed = c));
  return new Promise((res) => {
    ws.on("open", () => res({ ok: true, bot }));
    ws.on("unexpected-response", (_, r) => res({ ok: false, status: r.statusCode }));
    ws.on("error", () => res({ ok: false, status: 0 }));
  });
}
async function waitFor(fn, ms = 6000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return false; }

// ── access ──
check("No key is refused", (await api("GET", "me", null, "")).status === 401);
check("A made-up key is refused", (await api("GET", "me", null, "ab".repeat(24))).status === 401);
const me = await api("GET", "me");
check("Owner link works", me.status === 200 && me.me.owner === true);
const inv = await api("POST", "admins", { name: "Test Admin" });
check("Owner can invite an admin (key shown once)", inv.status === 200 && /^[0-9a-f]{48}$/.test(inv.key));
const me2 = await api("GET", "me", null, inv.key);
check("Invited admin's link works", me2.status === 200 && me2.me.name === "Test Admin" && !me2.me.owner);
const list = await api("GET", "admins");
check("Admin list never contains keys", list.admins.some((a) => a.name === "Test Admin") && !JSON.stringify(list).includes(inv.key));
check("Only the owner can delete admins", (await api("DELETE", "admins/" + inv.id, null, inv.key)).status === 403);

// ── questions ──
const seed = await api("POST", "questions/seed");
check("Starter questions load once", seed.status === 200 && (await api("POST", "questions/seed")).added === 0, `added ${seed.added}`);
check("A question needs 2+ answers", (await api("POST", "questions", { q: "Lonely?", answers: ["Yes"], correct: 0 })).status === 400);
const q5 = await api("POST", "questions", { q: "Test question <b>five</b>", answers: ["A", "B", "C", "D", "E"], correct: 3, category: "Test" });
const bank = (await api("GET", "questions")).questions;
const q5row = bank.find((x) => x.id === q5.id);
check("At most 3 answers are kept (the right one always), tags stripped", q5row?.answers.length === 3 && q5row.answers[q5row.correct] === "D" && !q5row.q.includes("<"));
const qc = await api("POST", "questions", { q: "Category test", answers: ["A", "B"], correct: 0, category: "team" });
check("A question keeps its category", bank.length >= 0 && (await api("GET", "questions")).questions.find((x) => x.id === qc.id)?.category === "team");
await api("DELETE", "questions/" + qc.id);
const cl0 = (await api("GET", "categories")).labels, cl1 = await api("PUT", "categories", { labels: { ...cl0, values: "Our <i>values</i>" } });
check("Category names can be renamed (tags stripped)", cl1.labels?.values === "Our values" && (await (await fetch(base + "/api/categories")).json()).labels.values === "Our values");
await api("PUT", "categories", { labels: cl0 });
const ed = await api("PUT", "questions/" + q5.id, { q: "Edited test question", answers: ["Right", "Wrong"], correct: 0 }, inv.key);
check("Invited admin can edit a question", ed.status === 200 && (await api("GET", "questions")).questions.find((x) => x.id === q5.id).q === "Edited test question");

// ── cars ──
const carsBefore = (await api("GET", "cars")).cars;
await api("PUT", "cars", { cars: { audi: { label: "Test Car Name", model: "Camry" } } });
const pub = await (await fetch(base + "/api/cars")).json();
check("Car names change and the game can read them", pub.cars.audi.label === "Test Car Name");
await api("PUT", "cars", { cars: { audi: carsBefore.audi } });

// ── races ──
const cr = await api("POST", "races", { name: "Admin test race", cap: 3, laps: 1, questionMode: "random", questionCount: 5, settings: { length: "medium", cutoffMin: 12, sfx: 0, music: 140, traffic: "exact", trafficCars: 5000, colleagues: ["Ada", " Bola ", "<b>Chidi</b>", ""], blockers: { bug: { count: 3, every: "1" } } } });
const code = cr.race?.code;
check("Create a race with 5 random questions", cr.status === 200 && cr.race.question_count === 5 && cr.race.question_ids.length === 5);
check("Traffic setting is saved (exact number capped at 1000)", cr.race.settings.traffic === "exact" && cr.race.settings.trafficCars === 1000);
{ const lr = await api("POST", "races", { name: "Long test race", cap: 2, questionMode: "random", questionCount: 3, settings: { length: "long" } }), bad = await api("POST", "races", { name: "Bad length", cap: 2, questionMode: "random", questionCount: 3, settings: { length: "marathon" } });
  check("Long route can be picked (anything unknown falls back to full)", lr.race?.settings?.length === "long" && bad.race?.settings?.length === "full");
  await api("DELETE", "races/" + lr.race.code); await api("DELETE", "races/" + bad.race.code); }
check("Time limit and sound levels are saved (music capped at 100%)", cr.race.settings.cutoffMin === 12 && cr.race.settings.sfx === 0 && cr.race.settings.music === 100);
check("Lekki settings are saved", cr.race.settings.length === "medium" && cr.race.settings.blockers.bug.count === 3 && cr.race.settings.blockers.bug.every === "1");
check("Friend names are saved and cleaned", JSON.stringify(cr.race.settings.colleagues) === JSON.stringify(["Ada", "Bola", "bChidi/b"]), JSON.stringify(cr.race.settings.colleagues));
const pick = await api("POST", "races", { name: "Hand-picked test", cap: 2, questionMode: "pick", questionIds: [q5.id, bank[0].id, "nope"] });
check("Hand-picked questions (unknown ids ignored)", pick.race?.question_ids.length === 2);
const det = await api("GET", "races/" + code);
check("Race details include the host key and picked questions", typeof det.hostKey === "string" && det.questions.length === 5 && det.status.phase === "lobby");
const info0 = await (await fetch(`${base}/api/rooms/${code}`)).json();
check("Race link opens (not listed publicly)", info0.code === code && !(await (await fetch(base + "/api/rooms")).json()).rooms.some((r) => r.code === code));

const a = await join(code, "Ada"), b = await join(code, "Bola");
await waitFor(() => b.bot.room?.players.length === 2);
check("Admin race: nobody is host by default (no fallback host)", a.bot.room.hostId === null && b.bot.room.hostId === null);
check("Admin race: room carries the questions and the cap", a.bot.room.questions.length === 5 && a.bot.room.cap === 3 && a.bot.room.managed === true);
a.bot.ws.send(JSON.stringify({ t: "start" }));
a.bot.ws.send(JSON.stringify({ t: "settings", questions: [{ q: "hack", a: "x", wrong: ["y"] }] }));
await sleep(500);
check("A player can't start the race or change questions", a.bot.room.phase === "lobby" && a.bot.room.questions.length === 5);
const c3 = await join(code, "Chi");
const c4 = await join(code, "Dayo");
check("Driver cap: 3 join, the 4th is turned away", c3.ok && !c4.ok && c4.status === 403);
const info1 = await (await fetch(`${base}/api/rooms/${code}`)).json();
check("Room info says full", info1.full === true);
const host = await join(code, "Host", { hostKey: det.hostKey });
check("The admin (host key) can still get in when full", host.ok);
await waitFor(() => host.bot.room?.hostId);
check("The admin is the host", host.bot.room.hostId && host.bot.room.players.find((p) => p.id === host.bot.room.hostId)?.name === "Host");
host.bot.ws.close(); c3.bot.ws.close();
await sleep(300);

check("Link off", (await api("PATCH", "races/" + code, { active: false })).race?.active === false);
const off = await join(code, "Late");
const info2 = await (await fetch(`${base}/api/rooms/${code}`)).json();
check("Link off: new people can't join, page says it's switched off", !off.ok && info2.closed === true);
check("Link off: people already in stay in", a.bot.ws.readyState === 1 && b.bot.ws.readyState === 1);
await api("PATCH", "races/" + code, { active: true });

const st = await api("POST", `races/${code}/start`);
await waitFor(() => a.bot.room?.phase === "countdown" || a.bot.room?.phase === "racing");
check("Admin starts the race from the admin site", st.status === 200 && ["countdown", "racing"].includes(a.bot.room.phase));
const watcher = await join(code, "Watcher");
check("During the race a newcomer can still watch", watcher.ok);
await waitFor(() => watcher.bot.room);
check("…as a watcher, not a driver", watcher.bot.room && !(Object.keys(watcher.bot.room.grid).some((id) => watcher.bot.room.players.find((p) => p.id === id)?.name === "Watcher")));
check("Questions can't change mid-race", (await api("PATCH", "races/" + code, { questionCount: 3 })).status === 409);
const en = await api("POST", `races/${code}/end`);
await waitFor(() => a.bot.room?.phase === "results");
check("Admin ends the race; everyone sees results", en.status === 200 && a.bot.room.phase === "results" && a.bot.room.results.length === 2);
check("Results carry points by category and a rank", a.bot.room.results.every((x) => x.cats && typeof x.cats.speed === "number" && x.rank >= 1));
await sleep(300);
const runs = await api("GET", "runs?code=" + code);
check("The finished race is saved in race history", runs.runs?.length === 1 && runs.runs[0].players === 2 && runs.runs[0].ended_by === "admin");
const run1 = runs.runs?.[0] && (await api("GET", "runs/" + runs.runs[0].id)).run;
check("History details list every driver with categories", run1?.results?.length === 2 && run1.results.every((x) => "speed" in x && "know" in x && x.detail));
await api("POST", `races/${code}/lobby`);
await waitFor(() => a.bot.room?.phase === "lobby");
check("Back to lobby: the link works again for the next round", a.bot.room.phase === "lobby");
const re = await api("PATCH", "races/" + code, { questionMode: "random", questionCount: 3, cap: 4 });
await waitFor(() => a.bot.room?.questions.length === 3);
check("Between rounds: re-pick questions and raise the cap", re.race.question_count === 3 && a.bot.room.cap === 4);

const del = await api("DELETE", "races/" + code);
await waitFor(() => a.bot.closed !== null);
check("Delete race: players are sent out, link is gone", del.ok && a.bot.closed === 4001 && (await fetch(`${base}/api/rooms/${code}`)).status === 404);
const kept = await api("GET", "runs?code=" + code);
check("Race history stays after the race is deleted", kept.runs?.length === 1);
if (kept.runs?.[0]) { const dr = await api("DELETE", "runs/" + kept.runs[0].id); check("Owner can delete a history entry", dr.ok === true && (await api("GET", "runs?code=" + code)).runs.length === 0); }
check("Admin API can't delete a room it didn't make", (await api("DELETE", "races/ZZZZZ")).status === 404);
for (const x of [b, watcher]) try { x.bot.ws.close(); } catch {}

// ── a normal home-page room still behaves as before ──
check("Game page can't make a group link without the browser's id", (await fetch(base + "/api/rooms", { method: "POST", body: JSON.stringify({ name: "No", laps: 1 }) })).status === 400);
const home = await (await fetch(base + "/api/rooms", { method: "POST", headers: { authorization: "Bearer " + OWNER }, body: JSON.stringify({ name: "Home test", laps: 1, isPublic: false }) })).json();
const h1 = await join(home.code, "First");
await waitFor(() => h1.bot.room);
check("Home-page room: first player is still host (unchanged)", h1.bot.room.hostId && h1.bot.room.managed === false);
h1.bot.ws.close();

// ── billboard pictures ──
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const upload = (bytes, type, q = "name=Test%20picture&w=1&h=1") => fetch(`${base}/api/admin/images?${q}`, { method: "POST", headers: { authorization: "Bearer " + OWNER, "content-type": type }, body: bytes });
const defaultsBefore = (await api("GET", "placements")).placements;
const sorted = (o) => JSON.stringify(Object.entries(o || {}).sort(([a], [b]) => (a < b ? -1 : 1)));
let imgId = null, raceB = null;
try {
  check("Upload needs an admin link", (await fetch(`${base}/api/admin/images`, { method: "POST", body: PNG })).status === 401);
  check("A text file dressed as a PNG is refused", (await upload(Buffer.from("<script>alert(1)</script>"), "image/png")).status === 415);
  check("Over 3 MB is refused", (await upload(Buffer.concat([PNG, Buffer.alloc(3.2 * 1024 * 1024)]), "image/png")).status === 413);
  const up = await (await upload(PNG, "text/html")).json();
  imgId = up.id;
  check("A real PNG uploads (type taken from the file, not the sender)", /^[a-z0-9]{12}$/.test(imgId || ""));
  const media = await fetch(`${base}/api/media/${imgId}`);
  const mbytes = Buffer.from(await media.arrayBuffer());
  check("Picture is served as PNG, can't run as a page", media.status === 200 && media.headers.get("content-type") === "image/png" && media.headers.get("x-content-type-options") === "nosniff" && /sandbox/.test(media.headers.get("content-security-policy") || "") && mbytes.equals(PNG));
  check("Unknown picture is 404", (await fetch(`${base}/api/media/zzzzzzzzzzzz`)).status === 404 && (await fetch(`${base}/api/media/../admin`)).status !== 200);
  check("Picture settings can change", (await api("PATCH", "images/" + imgId, { fit: "whole", bg: "#112233", name: "Renamed" })).image?.fit === "whole");
  // The old circuit is gone: a race can't carry its own boards any more, and only Lekki Run boards exist.
  const rb = await api("POST", "races", { name: "Billboard test", cap: 2, billboards: { c1: imgId, l60: imgId } });
  raceB = rb.race?.code;
  check("Old circuit boards are gone (race has no boards of its own)", raceB && sorted(rb.race?.billboards) === sorted({}) && !("circuit" in (await (await fetch(`${base}/api/billboards?room=${raceB}`)).json())));
  check("Defaults: only real spots for the right track are kept", sorted((await api("PUT", "placements/lekki", { placements: { ...defaultsBefore.lekki, l60: imgId, c1: imgId } })).placements) === sorted({ ...defaultsBefore.lekki, l60: imgId }));
  check("Lekki Run gets the default picture", (await (await fetch(`${base}/api/billboards`)).json()).lekki.l60?.url === `/api/media/${imgId}`);
  check("Images list shows where it's used", (await api("GET", "images")).images.find((x) => x.id === imgId)?.uses === 1);
  await api("PUT", "placements/lekki", { placements: defaultsBefore.lekki });
  const del = await api("DELETE", "images/" + imgId);
  const after = await (await fetch(`${base}/api/billboards?room=${raceB}`)).json();
  check("Delete picture: file gone, its boards go back to default", del.ok && (await fetch(`${base}/api/media/${imgId}`)).status === 404 && !JSON.stringify(after).includes(imgId));
  imgId = null;
} finally {
  if (imgId) await api("DELETE", "images/" + imgId);
  if (raceB) await api("DELETE", "races/" + raceB);
  await api("PUT", "placements/lekki", { placements: defaultsBefore.lekki });
}

// ── clean up ──
await api("DELETE", "races/" + pick.race.code);
await api("DELETE", "questions/" + q5.id);
const rm = await api("DELETE", "admins/" + inv.id);
check("Owner deletes the admin; their link stops working", rm.ok && (await api("GET", "me", null, inv.key)).status === 401);
const n = results.filter(Boolean).length;
console.log(`\n${n}/${results.length} passed`);
process.exit(n === results.length ? 0 : 1);

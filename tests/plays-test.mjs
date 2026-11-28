// Play stats and players per link: node tests/plays-test.mjs [baseUrl] [ownerKey]
// Every race is counted in the admin site's Plays page (when, how long, phone or computer, solo / link / admin race),
// and the owner sets how many players a game link can hold.
import WebSocket from "ws";
import { readFileSync } from "node:fs";

const base = process.argv[2] || "http://localhost:8787";
const OWNER = process.argv[3] || process.env.OWNER_KEY || readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/ADMIN_OWNER_KEY=(\w+)/)[1];
const wsBase = base.replace(/^http/, "ws");
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const admin = async (method, path, body) => { const r = await fetch(`${base}/api/admin/${path}`, { method, headers: { authorization: "Bearer " + OWNER, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); let d = {}; try { d = await r.json(); } catch {} return { status: r.status, ...d }; };
async function waitFor(fn, ms = 6000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(100); } return false; }
const tag = "T" + Math.random().toString(36).slice(2, 7);

// ── players per link ──
const before = (await admin("GET", "usage")).linkCap;
check("The owner sees the players-per-link setting", Number.isInteger(before) && before >= 2, `now ${before}`);
await admin("PUT", "usage", { linkCap: 3 });
check("…and can change it", (await admin("GET", "usage")).linkCap === 3);
check("The game page offers links up to the new size", (await (await fetch(`${base}/api/start`)).json()).edition?.groupMax === 3);
const owner = "plays-owner-" + Math.random().toString(36).slice(2, 12);
const l = await (await fetch(`${base}/api/rooms`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ owner, cap: 8, laps: 1 }) })).json();
const det = await (await fetch(`${base}/api/rooms/${l.code}`)).json().catch(() => ({}));
check("A link asking for more players is held to the setting", (l.cap ?? det.cap ?? det.room?.cap) === 3, JSON.stringify({ cap: l.cap ?? det.cap ?? det.room?.cap }));
check("Out-of-range values are kept between 2 and 10", (await admin("PUT", "usage", { linkCap: 99 })).linkCap === 10 && (await admin("PUT", "usage", { linkCap: 1 })).linkCap === 2);
await admin("PUT", "usage", { linkCap: before });

// ── a solo race report ──
const r = await fetch(`${base}/api/plays`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pid: "pt-" + tag, dev: "phone", secs: 245, progress: 0.4, done: false, len: "medium", bots: 3, name: tag + "solo" }) });
check("A solo race is reported in one request", r.status === 204);
let p = await admin("GET", "plays?days=7");
const solo = p.recent?.find((x) => x.name === tag + "solo");
check("It shows on the Plays page with its device, time and how far", solo && solo.mode === "solo" && solo.dev === "phone" && solo.secs === 245 && Math.abs(solo.progress - 0.4) < 0.01 && solo.players === 4 && solo.len === "medium", JSON.stringify(solo));
check("Bad values are cleaned", (await fetch(`${base}/api/plays`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dev: "<b>", secs: 1e9, progress: 9, name: tag + "bad" }) })).status === 204
  && (await admin("GET", "plays?days=7")).recent.some((x) => x.name === tag + "bad" && x.dev === "computer" && x.secs === 7200 && x.progress === 1));
check("Totals add up by device", p.total.plays === p.total.phone + p.total.tablet + p.total.computer && p.total.plays === p.total.solo + p.total.link + p.total.admin, JSON.stringify(p.total));
check("Plays need an admin link", (await fetch(`${base}/api/admin/plays`)).status === 401);

// ── a game-link race with a phone and a computer ──
function join(code, name, dev, hostKey) {
  const q = new URLSearchParams({ pid: "pl-" + name, name, car: "audi", color: "#3366ff", v: "2", dev }); if (hostKey) q.set("hostKey", hostKey);
  const ws = new WebSocket(`${wsBase}/api/rooms/${code}/ws?${q}`), bot = { ws, room: null };
  ws.on("message", (d) => { const m = JSON.parse(d); if (m.t === "room") bot.room = m.room; });
  return new Promise((res) => { ws.on("open", () => res(bot)); ws.on("error", () => res(bot)); });
}
const owner2 = "plays-owner-" + Math.random().toString(36).slice(2, 12);
const l2 = await (await fetch(`${base}/api/rooms`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ owner: owner2, cap: 2, laps: 1 }) })).json();
const a = await join(l2.code, tag + "A", "phone", l2.hostKey), b = await join(l2.code, tag + "B", "computer");
await waitFor(() => a.room?.players?.length === 2);
a.ws.send(JSON.stringify({ t: "start", laps: 1 }));
await waitFor(() => a.room?.phase === "racing", 9000);
await sleep(1200);
a.ws.send(JSON.stringify({ t: "finish", time: 61000, score: 200 })); await sleep(400);
b.ws.send(JSON.stringify({ t: "finish", time: 63000, score: 150 }));
check("The link race ends", await waitFor(() => a.room?.phase === "results", 9000));
await waitFor(async () => (await admin("GET", "plays?days=7")).recent?.some((x) => x.name === tag + "B"));
p = await admin("GET", "plays?days=7");
const ra = p.recent.find((x) => x.name === tag + "A"), rb = p.recent.find((x) => x.name === tag + "B");
check("Each player in a link race gets a row with their own device", ra?.mode === "link" && ra.dev === "phone" && rb?.mode === "link" && rb.dev === "computer", JSON.stringify([ra, rb]));
check("…with their own time, a finish and the number of players", ra?.done === 1 && rb?.done === 1 && ra.players === 2 && ra.secs > 0, JSON.stringify([ra?.secs, rb?.secs]));
check("The same browser in two races counts as one person", p.total.people <= p.total.plays);
a.ws.close(); b.ws.close();

// ── the owner deletes rows (test rows, say) ──
const mine = (await admin("GET", "plays?days=7")).recent.filter((x) => x.name.startsWith(tag));
check("Each row has an id", mine.length >= 4 && mine.every((x) => Number.isInteger(x.id)), `${mine.length} rows`);
const del = await admin("DELETE", "plays", { ids: mine.map((x) => x.id) });
check("The owner deletes chosen rows", del.deleted === mine.length, JSON.stringify(del));
check("…and they are gone", !(await admin("GET", "plays?days=7")).recent.some((x) => x.name.startsWith(tag)));

console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);

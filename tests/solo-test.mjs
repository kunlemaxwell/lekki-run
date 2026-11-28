// Solo games and the daily request limit: node tests/solo-test.mjs [baseUrl] [ownerKey]
// Checks the one-request game start, that requests are counted, that a solo game opened after the limit gets no music
// or pictures (and a race link still does), the limit's bounds, song types, group races needing an admin link, and the
// admin page's one-request race refresh. The limit is put back as it was at the end. Run it against a local server:
// it makes about 600 requests to reach the lowest limit.
import { readFileSync } from "node:fs";

const base = process.argv[2] || "http://localhost:8787";
const OWNER = process.argv[3] || readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/ADMIN_OWNER_KEY=(\w+)/)[1];
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, path, body) {
  const r = await fetch(`${base}/api/admin/${path}`, { method, headers: { authorization: "Bearer " + OWNER, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  let d = {}; try { d = await r.json(); } catch {}
  return { status: r.status, ...d };
}
const start = async (q = "") => (await fetch(base + "/api/start" + q)).json();

// 1. the game start in one request
const u0 = await api("GET", "usage");
const oldLimit = u0.limit;
check("Usage page answers with a limit and today's count", u0.status === 200 && Number.isFinite(u0.limit) && Number.isFinite(u0.today?.n) && u0.account === 100000);
const s1 = await start();
check("Solo start gives music, pictures, car names and labels in one request", s1.media === true && Array.isArray(s1.songs) && typeof s1.billboards === "object" && typeof s1.cars === "object" && typeof s1.labels === "object");
const u1 = await api("GET", "usage");
check("A solo game opening is counted", u1.today.plays === u0.today.plays + 1 && u1.today.n > u0.today.n, `${u0.today.n} → ${u1.today.n}`);

// 2. the limit's bounds
let r = await api("PUT", "usage", { limit: 5 });
check("Limit can't go under 500", r.limit === 500);
r = await api("PUT", "usage", { limit: 999999 });
check("Limit can't go over 90,000", r.limit === 90000);

// 3. reach the limit
await api("PUT", "usage", { limit: 500 });
const need = Math.max(0, 500 - (await api("GET", "usage")).today.n) + 40;
for (let k = 0; k < need; k += 25) await Promise.all(Array.from({ length: Math.min(25, need - k) }, () => fetch(base + "/api/categories").then((x) => x.arrayBuffer())));
await sleep(300);
const s2 = await start();
const u2 = await api("GET", "usage");
check("After the limit a solo game gets no music or pictures", s2.media === false && s2.songs.length === 0 && Object.keys(s2.billboards).length === 0, `count ${u2.today.n} of ${u2.limit}`);
check("…but still gets car names and labels, so it plays as usual", typeof s2.cars === "object" && typeof s2.labels === "object");
check("Games opened after the limit are counted separately", u2.today.limited >= 1);
const race0 = await api("POST", "races", { name: "Limit test race", cap: 5, questionMode: "random", questionCount: 2, settings: { length: "short" } });
const s3 = await start("?room=" + race0.race.code);
check("A link to an admin race still gets music and pictures", s3.media === true);
check("…but a made-up race code counts as solo and is limited", (await start("?room=ZZZZZ")).media === false);
await api("DELETE", "races/" + race0.race.code);

// 4. put the limit back
r = await api("PUT", "usage", { limit: oldLimit });
check("Limit put back", r.limit === oldLimit, String(oldLimit));
const s4 = await start();
check("Under the limit again: music and pictures are back", s4.media === (u2.today.n + 5 < oldLimit));

// 5. group links need the browser's id (tests/links-test.mjs checks the rest)
check("A group link from the game page needs the browser's id", (await fetch(base + "/api/rooms", { method: "POST", body: JSON.stringify({ name: "x" }) })).status === 400);
check("…and a made-up admin key doesn't skip that", (await fetch(base + "/api/rooms", { method: "POST", headers: { authorization: "Bearer " + "ab".repeat(16) }, body: JSON.stringify({ name: "x" }) })).status === 400);

// 6. song types
const wav = (() => { const n = 8000, b = Buffer.alloc(44 + n); b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVE", 8); b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40); b.fill(128, 44); return b; })();
const up = await (await fetch(`${base}/api/admin/songs?name=Solo+test+song`, { method: "POST", headers: { authorization: "Bearer " + OWNER, "content-type": "audio/wav" }, body: wav })).json();
check("Test song uploaded", !!up.id);
r = await api("PATCH", "songs/" + up.id, { kind: "  Afrobeats  " });
check("A song's type is saved (trimmed)", r.song?.kind === "Afrobeats");
const pl = await api("GET", "playlist");
await api("PUT", "playlist", { items: [...pl.items.map((x) => ({ songId: x.songId, plays: x.plays })), { songId: up.id, plays: 1 }] });
const s5 = await start();
check("The game gets each song's type", s5.songs.some((x) => x.id === up.id && x.kind === "Afrobeats"));
r = await api("PATCH", "songs/" + up.id, { kind: "" });
check("A type can be cleared", r.song?.kind === null);
await api("DELETE", "songs/" + up.id);

// 7. the admin page's race list with every race's state in one request
const made = await api("POST", "races", { name: "Solo test race", cap: 5, questionMode: "random", questionCount: 2, settings: { length: "short" } });
const all = await api("GET", "races?status=1");
const one = await api("GET", "races/" + made.race.code);
const st = all.status?.[made.race.code];
check("All races' state comes in one request, the same as asking one by one", !!st && st.status?.phase === one.status?.phase && st.hostKey === one.hostKey && st.questions.length === one.questions.length && st.race.code === one.race.code);
await api("DELETE", "races/" + made.race.code);

console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);

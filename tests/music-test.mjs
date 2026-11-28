// Race music: upload, play count, order, playlist, streaming with byte ranges, refusing fake files, delete.
// usage: node tests/music-test.mjs <base> [ownerKey]   (cleans up the songs it adds)
import { readFileSync } from "node:fs";
const base = process.argv[2] || "http://localhost:8787";
const OWNER = process.argv[3] || readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/ADMIN_OWNER_KEY=(\w+)/)[1];
let pass = 0, fail = 0; const check = (n, ok, x = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`); ok ? pass++ : fail++; };
const H = { authorization: "Bearer " + OWNER };
const api = async (method, path, body) => (await fetch(`${base}/api/admin/${path}`, { method, headers: { ...H, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
// a one-second silent WAV
const n = 8000, wav = Buffer.alloc(44 + n * 2); wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write("WAVE", 8); wav.write("fmt ", 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(n * 2, 40);
const up = (name, body, type = "audio/wav", headers = H) => fetch(`${base}/api/admin/songs?name=${encodeURIComponent(name)}`, { method: "POST", headers: { ...headers, "content-type": type }, body });
const ids = [];
try {
  check("Upload needs an admin link", (await up("x", wav, "audio/wav", {})).status === 401);
  check("A page dressed as an MP3 is refused", (await up("x", Buffer.from("<script>alert(1)</script>"), "audio/mpeg")).status === 415);
  for (const nm of ["Test song A", "Test song B"]) { const d = await (await up(nm, wav)).json(); if (d.id) ids.push(d.id); }
  check("Two songs upload", ids.length === 2);
  const before = (await api("GET", "playlist")).items; // the real play order, put back at the end
  check("New songs go on the end of the play order", before.slice(-2).map((x) => x.songId).join() === ids.join());
  const pl = async () => (await (await fetch(base + "/api/playlist")).json()).songs;
  const set = await api("PUT", "playlist", { items: [{ songId: ids[1], plays: 2 }, { songId: ids[0], plays: 99 }, { songId: ids[1], plays: 1 }, { songId: "nope", plays: 1 }] });
  check("A song can be in the play order twice, play counts kept between 1 and 20, unknown songs dropped", set.items.length === 3 && set.items[1].plays === 20 && set.items[0].songId === ids[1] && set.items[2].songId === ids[1]);
  const p1 = await pl();
  check("The game's playlist follows the play order, repeats included", p1.map((x) => x.id).join() === [ids[1], ids[0], ids[1]].join() && p1[0].plays === 2 && p1[0].url === "/api/song/" + ids[1]);
  await api("PUT", "playlist", { items: [{ songId: ids[1], plays: 1 }] });
  check("A song taken out of the play order doesn't play", !(await pl()).some((x) => x.id === ids[0]));
  await api("PUT", "playlist", { items: [...before, { songId: ids[0], plays: 1 }] });
  await api("DELETE", "songs/" + ids[0]);
  check("Deleting a song takes it out of the play order", !(await api("GET", "playlist")).items.some((x) => x.songId === ids[0]));
  await api("PUT", "playlist", { items: before.filter((x) => !ids.includes(x.songId)) });
  check("The real play order is back as it was", (await api("GET", "playlist")).items.map((x) => x.songId + x.plays).join() === before.filter((x) => !ids.includes(x.songId)).map((x) => x.songId + x.plays).join());
  const r = await fetch(`${base}/api/song/${ids[1]}`, { headers: { range: "bytes=0-43" } });
  check("Songs stream in parts (Safari needs this)", r.status === 206 && r.headers.get("content-range") === `bytes 0-43/${wav.length}` && (await r.arrayBuffer()).byteLength === 44 && r.headers.get("content-type") === "audio/wav");
  check("Unknown song is 404", (await fetch(`${base}/api/song/zzzzzzzzzzzz`)).status === 404);
} finally {
  for (const id of ids) await api("DELETE", "songs/" + id).catch(() => {});
}
check("Delete removes the song and its file", !(await api("GET", "songs")).songs.some((x) => ids.includes(x.id)) && (await fetch(`${base}/api/song/${ids[0]}`)).status === 404);
console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);

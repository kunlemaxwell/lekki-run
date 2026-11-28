// Lekki Run — admin store and admin API.
// One Durable Object (Admin, SQLite) holds admins, the question bank, races made from the admin site and car names.
// Admins get in with private links: the link carries a random key; only its SHA-256 hash is stored.
import { DurableObject } from "cloudflare:workers";
import { EDITION } from "./edition.js";
import { PACKS } from "./packs.js";

export const CAR_IDS = ["audi","lambo","prado","lexus","suv","pickup"];
export const DEFAULT_CAR_LABELS = {
  prado: { label: "Land Cruiser Prado", model: "Land Cruiser Prado 70th Anniversary" },
  lexus: { label: "Lexus RX 350", model: "Lexus RX 350" },
  audi: { label: "Audi R8", model: "Audi R8" },
  lambo: { label: "Lamborghini", model: "Lamborghini Aventador" },
  suv: { label: "Range Rover", model: "Range Rover" },
  pickup: { label: "Toyota Hilux", model: "Toyota Hilux pickup" },
};
// Settings for the Lekki Run.
export const BLOCKERS = ["bug", "lazy", "negative", "roadworks", "traffic"]; // traffic = number of hold-ups (0 to 7)
export const DEFAULT_COLLEAGUES = ["Ada", "Tunde", "Ngozi", "Emeka", "Bisi", "Chidi", "Funke", "Yemi"];
export const LENGTHS = { short: "Short (about 3 min, from Victoria Island)", medium: "Medium (about 5 min, from the end of the bridge)", full: "Full route (about 7 min, from Iyana-Oworo)", long: "Long (about 11 min, from Ikeja)" };
// Billboard pictures (files live in R2; the list and where they go live here).
export const IMAGE_MAX_BYTES = 3 * 1024 * 1024, IMAGE_MAX_COUNT = 200;
export const TRACKS = { lekki: "l" }; // spot ids start with this letter
const cleanFit = (v) => (v === "whole" ? "whole" : "fill");
const cleanBg = (v) => (/^#[0-9a-f]{6}$/i.test(String(v)) ? String(v).toLowerCase() : "#ffffff");
const spotOk = (track, spot) => new RegExp(`^${TRACKS[track]}(\\d{1,5}|finish)$`).test(spot) || (track === "lekki" && /^p\d{1,5}$/.test(spot)); // "lfinish" = the banner over the finish line; "p…" = the long route's Ikeja stretch
// Sniff the real type from the first bytes; never trust the uploader's content type.
export function imageType(bytes) {
  const b = new Uint8Array(bytes.slice(0, 12));
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}
// Songs for the race music. Same rule: the type comes from the file's first bytes.
export const SONG_MAX_BYTES = 20 * 1024 * 1024, SONG_MAX_COUNT = 60, PLAYLIST_MAX = 200;
export function audioType(bytes) {
  const b = new Uint8Array(bytes.slice(0, 12)), str = (a, z) => String.fromCharCode(...b.slice(a, z));
  if (str(0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  if (str(4, 8) === "ftyp") return "audio/mp4";
  if (str(0, 4) === "OggS") return "audio/ogg";
  if (str(0, 4) === "RIFF" && str(8, 12) === "WAVE") return "audio/wav";
  if (str(0, 4) === "fLaC") return "audio/flac";
  return null;
}
export const CAP_MIN = 2, CAP_MAX = 40, CAP_DEFAULT = 12;

const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max);
const now = () => Date.now();
const rid = (n = 10) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
export const newImageId = () => rid(12);
export const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
export async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Question categories: a fixed key, a name the admin can change. Anything else (older names) counts as knowledge.
export const CAT_KEYS = ["know", "team", "values"];
export const catKey = (c) => (CAT_KEYS.includes(c) ? c : "know");
// At most 3 answers: the Lekki Run has at most 3 roads at a split. A longer old list keeps the right answer and the first two others.
export function cleanQuestion(x) {
  const q = clean(x?.q, 140);
  let answers = (Array.isArray(x?.answers) ? x.answers : []).map((a) => clean(a, 60)).filter(Boolean);
  let correct = Math.max(0, Math.min(answers.length - 1, parseInt(x?.correct) || 0));
  if (answers.length > 3) { const right = answers[correct]; answers = [right, ...answers.filter((_, i) => i !== correct)].slice(0, 3); correct = 0; }
  if (!q || answers.length < 2) return null;
  return { q, answers, correct, category: catKey(x?.category) };
}
const lvl = (v) => (v === undefined || v === null || v === "" ? 100 : Math.max(0, Math.min(100, Math.round(Number(v) / 5) * 5 || 0)));
export function cleanRaceSettings(s) {
  s = s && typeof s === "object" ? s : {};
  const blockers = {}, DEF = { bug: 8, lazy: 5, negative: 5, roadworks: 3, traffic: 7 };
  for (const b of BLOCKERS) {
    const v = s.blockers?.[b];
    const count = v && v.count !== undefined && v.count !== "" ? Math.max(0, Math.min(b === "traffic" ? 7 : 20, parseInt(v.count) || 0)) : DEF[b];
    const every = ["random", "0.5", "1", "2", "3"].includes(String(v?.every)) ? String(v.every) : "random";
    blockers[b] = { count, every };
  }
  // colleagues to pick up: a list of names (their number is the number of pick-up bays)
  const names = (Array.isArray(s.colleagues) ? s.colleagues : DEFAULT_COLLEAGUES).map((n) => clean(n, 18)).filter(Boolean).slice(0, 12);
  return {
    length: s.length in LENGTHS ? s.length : "full",
    joinMinutes: Math.max(0, Math.min(60, parseInt(s.joinMinutes) || 0)),
    cutoffMin: Math.max(0, Math.min(60, parseInt(s.cutoffMin) || 0)), // time limit: the race ends for everyone after this many minutes (0 = none)
    traffic: ["off", "low", "normal", "high", "exact"].includes(s.traffic) ? s.traffic : "normal", // other cars on the road
    trafficCars: Math.max(0, Math.min(1000, parseInt(s.trafficCars) || 0)), // used when traffic is "exact"
    sfx: lvl(s.sfx), music: lvl(s.music), // the race's game sounds and music, 0–100% (each player can only go lower)
    pickups: s.pickups !== false,
    colleagues: names,
    blockers,
  };
}

export const USAGE_DEFAULT = EDITION.usageDefault || 20000, USAGE_MIN = 500, USAGE_MAX = 90000;
export const LINK_CAP_MAX = 10, PLAYS_DAY_MAX = 5000, PLAY_MODES = ["solo", "link", "admin"], PLAY_DEVS = ["phone", "tablet", "computer"];
export const GROUP_MAX = EDITION.groupMax || 4, LINK_DAYS = 7, LINK_MAX = 300, LINK_IP_HOUR = 6;
// What a group race costs in Cloudflare requests: each driver's game sends about 16 updates a second and Cloudflare
// counts 20 of them as one request. Seconds per race length (with some room for the slower drivers).
export const RACE_SECONDS = { short: 240, medium: 360, full: 480, long: 780 };
export const raceCost = (drivers, length) => Math.ceil(drivers * (RACE_SECONDS[length] || 480) * (1000 / 60) / 20) + drivers * 4;
const parseRefs = (s) => { try { const o = JSON.parse(s || "{}"); return o && typeof o === "object" ? o : {}; } catch { return {}; } };
const cleanTopicQs = (list) => (Array.isArray(list) ? list : []).map((x) => ({ q: clean(x?.q, 140), a: clean(x?.a, 60), wrong: (Array.isArray(x?.wrong) ? x.wrong : []).map((w) => clean(w, 60)).filter(Boolean).slice(0, 2), cat: catKey(x?.cat) })).filter((x) => x.q && x.a && x.wrong.length).slice(0, 60);
const today = (plusDays = 0) => new Date(Date.now() + plusDays * 864e5).toISOString().slice(0, 10);

export class Admin extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS admins (id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT UNIQUE NOT NULL, created_at INTEGER, created_by TEXT, last_seen INTEGER);
      CREATE TABLE IF NOT EXISTS questions (id TEXT PRIMARY KEY, q TEXT NOT NULL, answers TEXT NOT NULL, correct INTEGER NOT NULL, category TEXT, created_at INTEGER, updated_at INTEGER);
      CREATE TABLE IF NOT EXISTS races (code TEXT PRIMARY KEY, name TEXT NOT NULL, host_key TEXT NOT NULL, cap INTEGER NOT NULL, active INTEGER NOT NULL, laps INTEGER NOT NULL,
        question_mode TEXT, question_count INTEGER, question_ids TEXT, settings TEXT, created_at INTEGER, created_by TEXT);
      CREATE TABLE IF NOT EXISTS cars (id TEXT PRIMARY KEY, label TEXT, model TEXT);
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, w INTEGER, h INTEGER, size INTEGER, fit TEXT, bg TEXT, created_at INTEGER, created_by TEXT);
      CREATE TABLE IF NOT EXISTS songs (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER, ord INTEGER, plays INTEGER, active INTEGER, created_at INTEGER, created_by TEXT);
      CREATE TABLE IF NOT EXISTS placements (scope TEXT NOT NULL, spot TEXT NOT NULL, image_id TEXT NOT NULL, PRIMARY KEY (scope, spot));
      CREATE TABLE IF NOT EXISTS playlist_items (id TEXT PRIMARY KEY, song_id TEXT NOT NULL, ord INTEGER NOT NULL, plays INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, code TEXT NOT NULL, race_id INTEGER NOT NULL, race_name TEXT, started_at INTEGER, ended_at INTEGER, length TEXT, cutoff_min INTEGER,
        ended_by TEXT, questions INTEGER, players INTEGER, winner TEXT, UNIQUE (code, race_id));
      CREATE TABLE IF NOT EXISTS run_results (run_id TEXT NOT NULL, rank INTEGER NOT NULL, pid TEXT, name TEXT, car TEXT, color TEXT, place INTEGER, time_ms INTEGER, progress REAL,
        total INTEGER, speed INTEGER, team INTEGER, vals INTEGER, know INTEGER, detail TEXT, PRIMARY KEY (run_id, rank));
      CREATE TABLE IF NOT EXISTS plays (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, day TEXT NOT NULL, mode TEXT, dev TEXT, secs INTEGER, progress REAL, done INTEGER, players INTEGER, len TEXT, who TEXT, name TEXT);
      CREATE INDEX IF NOT EXISTS plays_day ON plays (day);
      CREATE TABLE IF NOT EXISTS usage (day TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0, plays INTEGER NOT NULL DEFAULT 0, limited INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS board_templates (id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL, topic INTEGER NOT NULL DEFAULT 0, questions TEXT, ord INTEGER, created_at INTEGER, updated_at INTEGER);
      CREATE TABLE IF NOT EXISTS links (code TEXT PRIMARY KEY, owner TEXT NOT NULL, host_key TEXT, ip TEXT, cap INTEGER, topic TEXT, created_at INTEGER, last_used INTEGER);
      CREATE TABLE IF NOT EXISTS blobs (k TEXT NOT NULL, part INTEGER NOT NULL, data BLOB, type TEXT, size INTEGER, PRIMARY KEY (k, part));
    `);
    if (EDITION.topics && !this.sql.exec("SELECT v FROM meta WHERE k = 'packs_v1'").toArray().length) { // the public copy comes with its topic packs
      for (const [k, p] of PACKS.entries()) this.sql.exec("INSERT OR REPLACE INTO board_templates (id, name, data, topic, questions, ord, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?)",
        p.id, p.name, JSON.stringify(p.boards), JSON.stringify(p.questions), k, now(), now());
      this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('packs_v1', '1')");
    }
    // Songs can have a type (for example Afrobeats or Lo-fi) that players can choose from in solo games.
    if (!this.sql.exec("PRAGMA table_info(songs)").toArray().some((c) => c.name === "kind")) this.sql.exec("ALTER TABLE songs ADD COLUMN kind TEXT");
    // The play order used to be one place per song; now a song can be in it more than once. Fill it once from the old order.
    if (!this.sql.exec("SELECT v FROM meta WHERE k = 'playlist_v2'").toArray().length) {
      this.sql.exec("DELETE FROM playlist_items"); let k = 0;
      for (const x of this.sql.exec("SELECT id, plays FROM songs WHERE active = 1 ORDER BY ord, created_at").toArray()) this.sql.exec("INSERT INTO playlist_items (id, song_id, ord, plays) VALUES (?, ?, ?, ?)", rid(12), x.id, k++, x.plays || 1);
      this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('playlist_v2', '1')");
    }
  }

  // ── access ──
  async auth(keyHash, ownerHash) {
    if (ownerHash && keyHash === ownerHash) return { id: "owner", name: "Owner", owner: true };
    const r = this.sql.exec("SELECT id, name FROM admins WHERE key_hash = ?", keyHash).toArray()[0];
    if (!r) return null;
    this.sql.exec("UPDATE admins SET last_seen = ? WHERE id = ?", now(), r.id);
    return { id: r.id, name: r.name, owner: false };
  }
  listAdmins() {
    return this.sql.exec("SELECT id, name, created_at, created_by, last_seen FROM admins ORDER BY created_at").toArray();
  }
  addAdmin(name, keyHash, by) {
    const id = rid();
    this.sql.exec("INSERT INTO admins (id, name, key_hash, created_at, created_by) VALUES (?, ?, ?, ?, ?)", id, clean(name, 40) || "Admin", keyHash, now(), by);
    return id;
  }
  removeAdmin(id) { this.sql.exec("DELETE FROM admins WHERE id = ?", id); return true; }

  // ── questions ──
  listQuestions() {
    return this.sql.exec("SELECT * FROM questions ORDER BY created_at").toArray().map((r) => ({ ...r, answers: JSON.parse(r.answers) }));
  }
  saveQuestion(x, id) {
    const q = cleanQuestion(x);
    if (!q) return { error: "A question needs text and 2 or 3 answers." };
    if (id) {
      const n = this.sql.exec("UPDATE questions SET q = ?, answers = ?, correct = ?, category = ?, updated_at = ? WHERE id = ?", q.q, JSON.stringify(q.answers), q.correct, q.category, now(), id).rowsWritten;
      if (!n) return { error: "Question not found." };
    } else {
      if (this.sql.exec("SELECT COUNT(*) AS n FROM questions").one().n >= 500) return { error: "The bank is full (500 questions)." };
      id = rid();
      this.sql.exec("INSERT INTO questions (id, q, answers, correct, category, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)", id, q.q, JSON.stringify(q.answers), q.correct, q.category, now(), now());
    }
    return { id };
  }
  // names of the question categories (and the score categories that go with them)
  catLabels() {
    const def = { know: "Knowledge", team: "Teamwork", values: "Values", speed: "Speed" };
    try { return { ...def, ...JSON.parse(this.sql.exec("SELECT v FROM meta WHERE k = 'cat_labels'").toArray()[0]?.v || "{}") }; } catch { return def; }
  }
  setCatLabels(x) {
    const cur = this.catLabels(), next = {};
    for (const k of ["know", "team", "values", "speed"]) next[k] = clean(String(x?.[k] ?? "").replace(/<[^>]*>/g, ""), 30) || cur[k];
    this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('cat_labels', ?)", JSON.stringify(next));
    return next;
  }
  deleteQuestion(id) { this.sql.exec("DELETE FROM questions WHERE id = ?", id); return true; }
  seedQuestions(list) {
    if (this.sql.exec("SELECT v FROM meta WHERE k = 'seeded'").toArray().length) return { added: 0 };
    let added = 0;
    for (const x of list) if (!this.saveQuestion(x).error) added++;
    this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('seeded', '1')");
    return { added };
  }
  // Questions for a race: hand-picked ids, or a random pick of `count` from the bank.
  pickQuestions(mode, count, ids) {
    const bank = this.listQuestions();
    if (mode === "pick") {
      const set = new Map(bank.map((q) => [q.id, q]));
      return (Array.isArray(ids) ? ids : []).map((id) => set.get(id)).filter(Boolean).slice(0, 80);
    }
    const n = Math.max(1, Math.min(80, parseInt(count) || 15, bank.length));
    const a = [...bank];
    for (let i = a.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
    return a.slice(0, n);
  }

  // ── races ──
  listRaces() {
    return this.sql.exec("SELECT code, name, cap, active, laps, question_mode, question_count, question_ids, settings, created_at, created_by FROM races ORDER BY created_at DESC").toArray()
      .map((r) => ({ ...r, active: !!r.active, question_ids: JSON.parse(r.question_ids || "[]"), settings: JSON.parse(r.settings || "{}"), billboards: this.getPlacements("race:" + r.code) }));
  }
  getRace(code) {
    const r = this.sql.exec("SELECT * FROM races WHERE code = ?", code).toArray()[0];
    return r ? { ...r, active: !!r.active, question_ids: JSON.parse(r.question_ids || "[]"), settings: JSON.parse(r.settings || "{}"), billboards: this.getPlacements("race:" + code) } : null;
  }
  addRace(r) {
    this.sql.exec(
      "INSERT INTO races (code, name, host_key, cap, active, laps, question_mode, question_count, question_ids, settings, created_at, created_by) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)",
      r.code, r.name, r.hostKey, r.cap, r.laps, r.questionMode, r.questionCount, JSON.stringify(r.questionIds), JSON.stringify(r.settings), now(), r.by,
    );
  }
  updateRace(code, f) {
    const cur = this.getRace(code);
    if (!cur) return null;
    const next = {
      name: f.name ?? cur.name, cap: f.cap ?? cur.cap, active: f.active ?? cur.active, laps: f.laps ?? cur.laps,
      question_mode: f.questionMode ?? cur.question_mode, question_count: f.questionCount ?? cur.question_count,
      question_ids: f.questionIds ?? cur.question_ids, settings: f.settings ?? cur.settings,
    };
    this.sql.exec("UPDATE races SET name = ?, cap = ?, active = ?, laps = ?, question_mode = ?, question_count = ?, question_ids = ?, settings = ? WHERE code = ?",
      next.name, next.cap, next.active ? 1 : 0, next.laps, next.question_mode, next.question_count, JSON.stringify(next.question_ids), JSON.stringify(next.settings), code);
    return this.getRace(code);
  }
  deleteRace(code) { this.clearPlacements("race:" + code); return this.sql.exec("DELETE FROM races WHERE code = ?", code).rowsWritten > 0; }

  // ── race history: every finished run of an admin race, with each player's points ──
  saveRun(r) {
    if (this.sql.exec("SELECT id FROM runs WHERE code = ? AND race_id = ?", r.code, r.raceId).toArray().length) return { ok: true, again: true };
    const id = rid(12), list = Array.isArray(r.results) ? r.results.slice(0, 60) : [];
    this.sql.exec("INSERT INTO runs (id, code, race_id, race_name, started_at, ended_at, length, cutoff_min, ended_by, questions, players, winner) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id, r.code, r.raceId, clean(r.name, 40), r.startedAt || 0, r.endedAt || now(), clean(r.length, 10), parseInt(r.cutoffMin) || 0, clean(r.endedBy, 10), parseInt(r.questions) || 0, list.length, clean(list[0]?.name, 18) || null);
    list.forEach((x, k) => this.sql.exec("INSERT INTO run_results (run_id, rank, pid, name, car, color, place, time_ms, progress, total, speed, team, vals, know, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id, k + 1, clean(x.id, 40), clean(x.name, 18), clean(x.car, 12), clean(x.color, 7), parseInt(x.place) || 0, x.time == null ? null : parseInt(x.time), Number(x.progress) || 0,
      parseInt(x.score) || 0, parseInt(x.cats?.speed) || 0, parseInt(x.cats?.team) || 0, parseInt(x.cats?.values) || 0, parseInt(x.cats?.know) || 0, JSON.stringify(x.detail || {}).slice(0, 4000)));
    return { ok: true, id };
  }
  listRuns(code) {
    const q = code ? this.sql.exec("SELECT * FROM runs WHERE code = ? ORDER BY ended_at DESC LIMIT 200", code) : this.sql.exec("SELECT * FROM runs ORDER BY ended_at DESC LIMIT 200");
    return q.toArray();
  }
  getRun(id) {
    const run = this.sql.exec("SELECT * FROM runs WHERE id = ?", id).toArray()[0];
    if (!run) return null;
    run.results = this.sql.exec("SELECT * FROM run_results WHERE run_id = ? ORDER BY rank", id).toArray().map((r) => ({ ...r, detail: JSON.parse(r.detail || "{}") }));
    return run;
  }
  deleteRun(id) { this.sql.exec("DELETE FROM run_results WHERE run_id = ?", id); return this.sql.exec("DELETE FROM runs WHERE id = ?", id).rowsWritten > 0; }

  // ── race music: songs in play order, each played "plays" times before the next ──
  listSongs() { return this.sql.exec("SELECT * FROM songs ORDER BY ord, created_at").toArray().map((r) => ({ ...r, active: !!r.active })); }
  canAddSong() { return this.sql.exec("SELECT COUNT(*) AS n FROM songs").one().n < SONG_MAX_COUNT; }
  addSong(x) {
    const ord = (this.sql.exec("SELECT MAX(ord) AS m FROM songs").one().m ?? -1) + 1;
    this.sql.exec("INSERT INTO songs (id, name, type, size, ord, plays, active, created_at, created_by) VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?)", x.id, clean(x.name, 80) || "Song", x.type, x.size, ord, now(), x.by);
    // a new song goes on the end of the play order
    if (this.sql.exec("SELECT COUNT(*) AS n FROM playlist_items").one().n < PLAYLIST_MAX)
      this.sql.exec("INSERT INTO playlist_items (id, song_id, ord, plays) VALUES (?, ?, ?, 1)", rid(12), x.id, (this.sql.exec("SELECT MAX(ord) AS m FROM playlist_items").one().m ?? -1) + 1);
    return x.id;
  }
  // The play order: [{ id, songId, name, plays }]. A song can appear any number of times.
  listPlaylist() {
    return this.sql.exec("SELECT p.id, p.song_id, p.plays, s.name, s.kind FROM playlist_items p JOIN songs s ON s.id = p.song_id ORDER BY p.ord").toArray().map((r) => ({ id: r.id, songId: r.song_id, name: r.name, kind: r.kind || "", plays: r.plays }));
  }
  setPlaylist(items) {
    const songs = new Set(this.sql.exec("SELECT id FROM songs").toArray().map((r) => r.id));
    const list = (Array.isArray(items) ? items : []).filter((x) => songs.has(x?.songId)).slice(0, PLAYLIST_MAX);
    this.sql.exec("DELETE FROM playlist_items");
    list.forEach((x, k) => this.sql.exec("INSERT INTO playlist_items (id, song_id, ord, plays) VALUES (?, ?, ?, ?)", rid(12), x.songId, k, Math.max(1, Math.min(20, parseInt(x.plays) || 1))));
    // keep the old columns roughly right, so an older version of the game (after a rollback) still plays something sensible
    for (const id of songs) { const k = list.findIndex((x) => x.songId === id); this.sql.exec("UPDATE songs SET active = ?, ord = ?, plays = ? WHERE id = ?", k >= 0 ? 1 : 0, k >= 0 ? k : 999, k >= 0 ? Math.max(1, Math.min(20, parseInt(list[k].plays) || 1)) : 1, id); }
    return this.listPlaylist();
  }
  updateSong(id, x) {
    const cur = this.sql.exec("SELECT * FROM songs WHERE id = ?", id).toArray()[0];
    if (!cur) return null;
    if (x.kind !== undefined) this.sql.exec("UPDATE songs SET kind = ? WHERE id = ?", clean(x.kind, 30) || null, id);
    this.sql.exec("UPDATE songs SET name = ?, plays = ?, active = ? WHERE id = ?",
      x.name !== undefined ? clean(x.name, 80) || cur.name : cur.name, x.plays !== undefined ? Math.max(1, Math.min(20, parseInt(x.plays) || 1)) : cur.plays, x.active !== undefined ? (x.active ? 1 : 0) : cur.active, id);
    return { ...this.sql.exec("SELECT * FROM songs WHERE id = ?", id).one() };
  }
  orderSongs(ids) {
    const have = new Set(this.listSongs().map((x) => x.id)); let k = 0;
    for (const id of Array.isArray(ids) ? ids : []) if (have.delete(id)) this.sql.exec("UPDATE songs SET ord = ? WHERE id = ?", k++, id);
    for (const id of have) this.sql.exec("UPDATE songs SET ord = ? WHERE id = ?", k++, id); // any left out keep their place at the end
    return this.listSongs();
  }
  deleteSong(id) { this.sql.exec("DELETE FROM playlist_items WHERE song_id = ?", id); return this.sql.exec("DELETE FROM songs WHERE id = ?", id).rowsWritten > 0; }
  playlist() { return this.listPlaylist().map((x) => ({ id: x.songId, name: x.name, kind: x.kind, plays: x.plays, url: "/api/song/" + x.songId })); }

  // ── daily request limit ──
  // The Cloudflare free plan allows about 100,000 Worker requests a day for the whole account. The game counts its own
  // requests per day (UTC, like Cloudflare) and, once the limit is reached, solo games carry on without music and pictures,
  // so each one costs a single request. Races made in the admin site are never stopped. This holds back normal play; it
  // can't stop someone calling the server on purpose, because Cloudflare counts a refused request too.
  usageLimit() { const v = parseInt(this.sql.exec("SELECT v FROM meta WHERE k = 'daily_limit'").toArray()[0]?.v); return Number.isFinite(v) ? v : USAGE_DEFAULT; }
  setUsageLimit(v) { const n = Math.max(USAGE_MIN, Math.min(USAGE_MAX, parseInt(v) || USAGE_DEFAULT)); this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('daily_limit', ?)", String(n)); return this.usage(); }
  addUsage(n) {
    n = Math.max(0, Math.min(10000, n | 0)); if (!n) return;
    this.sql.exec("INSERT INTO usage (day, n) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET n = n + excluded.n", today(), n);
  }
  // A solo game opening: counts its requests and says whether it may use music and pictures today.
  soloOpen(n, solo) {
    this.addUsage(n); const d = today(), used = this.sql.exec("SELECT n FROM usage WHERE day = ?", d).toArray()[0]?.n || 0, limit = this.usageLimit(), ok = !solo || used < limit;
    if (solo) this.sql.exec(`INSERT INTO usage (day, ${ok ? "plays" : "limited"}) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET ${ok ? "plays = plays + 1" : "limited = limited + 1"}`, d);
    return ok;
  }
  // Everything a game page needs when it opens, in one request (it used to take four).
  // Only a link to a race made in the admin site is never limited; anything else counts as a solo game.
  gameStart(n, code, want) {
    const race = code ? this.sql.exec("SELECT 1 FROM races WHERE code = ?", code).toArray().length > 0 : false;
    const media = this.soloOpen(n, !race);
    if (code && !race) this.touchLink(code);
    // a topic: a group link's own, else what the player asked for (or one at random)
    const topic = race ? null : code ? (this.linkTopic(code) ? this.topics().find((t) => t.id === this.linkTopic(code)) || null : null) : this.pickTopic(want);
    return {
      media, over: this.overLimit(), billboards: media ? this.billboards(code, topic?.id) : {}, songs: media ? this.playlist() : [], labels: this.catLabels(), cars: this.cars(),
      topics: this.topics(), topic: topic ? { id: topic.id, name: topic.name, questions: code ? [] : this.topicQuestions(topic.id) } : null,
      edition: { id: EDITION.id, groupMax: this.linkCap(), installUrl: EDITION.installUrl || "" },
    };
  }
  usage() {
    this.sql.exec("DELETE FROM usage WHERE day < ?", today(-60)); // keep two months
    const days = this.sql.exec("SELECT day, n, plays, limited FROM usage ORDER BY day DESC LIMIT 14").toArray();
    return { linkCap: this.linkCap(), linkCapMax: LINK_CAP_MAX, limit: this.usageLimit(), today: days.find((x) => x.day === today()) || { day: today(), n: 0, plays: 0, limited: 0 }, days, account: 100000 };
  }

  // ── players per game link (the links players make on the game page; admin races have their own cap) ──
  linkCap() { const v = parseInt(this.sql.exec("SELECT v FROM meta WHERE k = 'link_cap'").toArray()[0]?.v); return Number.isFinite(v) ? Math.max(2, Math.min(LINK_CAP_MAX, v)) : GROUP_MAX; }
  setLinkCap(v) { const n = Math.max(2, Math.min(LINK_CAP_MAX, parseInt(v) || GROUP_MAX)); this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('link_cap', ?)", String(n)); return this.usage(); }

  // ── play stats: one row per player per race (solo, game link or admin race), kept 90 days ──
  // who = a short fingerprint of the random browser id, so people can be counted without knowing who they are.
  addPlays(rows) {
    const d = today(); if (this.sql.exec("SELECT COUNT(*) AS n FROM plays WHERE day = ?", d).one().n >= PLAYS_DAY_MAX) return { ok: false };
    const num = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || 0));
    for (const r of (Array.isArray(rows) ? rows : []).slice(0, 60))
      this.sql.exec("INSERT INTO plays (at, day, mode, dev, secs, progress, done, players, len, who, name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        Math.min(now(), parseInt(r.at) || now()), d, PLAY_MODES.includes(r.mode) ? r.mode : "solo", PLAY_DEVS.includes(r.dev) ? r.dev : "computer",
        Math.round(num(r.secs, 0, 7200)), Math.round(num(r.progress, 0, 1) * 1000) / 1000, r.done ? 1 : 0, Math.round(num(r.players, 1, 60)) || 1,
        clean(r.len, 10) || "", clean(r.who, 16) || "", clean(r.name, 18) || "");
    return { ok: true };
  }
  deletePlays(ids) {
    let n = 0;
    for (const id of (Array.isArray(ids) ? ids : []).slice(0, 500)) { const k = parseInt(id); if (k > 0) n += this.sql.exec("DELETE FROM plays WHERE id = ?", k).rowsWritten; }
    return { ok: true, deleted: n };
  }
  playStats(days = 30) {
    this.sql.exec("DELETE FROM plays WHERE day < ?", today(-90));
    days = Math.max(1, Math.min(90, parseInt(days) || 30)); const from = today(-(days - 1));
    const cols = "COUNT(*) AS plays, COUNT(DISTINCT who) AS people, SUM(dev = 'phone') AS phone, SUM(dev = 'tablet') AS tablet, SUM(dev = 'computer') AS computer, SUM(secs) AS secs, SUM(done) AS done, SUM(mode = 'solo') AS solo, SUM(mode = 'link') AS link, SUM(mode = 'admin') AS admin";
    return {
      days, from,
      total: this.sql.exec(`SELECT ${cols} FROM plays WHERE day >= ?`, from).one(),
      perDay: this.sql.exec(`SELECT day, ${cols} FROM plays WHERE day >= ? GROUP BY day ORDER BY day DESC`, from).toArray(),
      recent: this.sql.exec("SELECT id, at, mode, dev, secs, progress, done, players, len, name FROM plays WHERE day >= ? ORDER BY at DESC LIMIT 300", from).toArray(),
    };
  }

  // ── billboard pictures ──
  listImages() {
    const uses = new Map();
    for (const r of this.sql.exec("SELECT image_id, COUNT(*) AS n FROM placements GROUP BY image_id").toArray()) uses.set(r.image_id, r.n);
    return this.sql.exec("SELECT * FROM images ORDER BY created_at DESC").toArray().map((r) => ({ ...r, uses: uses.get(r.id) || 0 }));
  }
  canAddImage() { return this.sql.exec("SELECT COUNT(*) AS n FROM images").one().n < IMAGE_MAX_COUNT; }
  addImage(x) {
    const id = /^[a-z0-9]{12}$/.test(x.id || "") ? x.id : rid(12);
    this.sql.exec("INSERT INTO images (id, name, type, w, h, size, fit, bg, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id, clean(x.name, 60) || "Picture", x.type, Math.max(0, Math.min(10000, parseInt(x.w) || 0)), Math.max(0, Math.min(10000, parseInt(x.h) || 0)), x.size, cleanFit(x.fit), cleanBg(x.bg), now(), x.by);
    return id;
  }
  updateImage(id, x) {
    const cur = this.sql.exec("SELECT * FROM images WHERE id = ?", id).toArray()[0];
    if (!cur) return null;
    this.sql.exec("UPDATE images SET name = ?, fit = ?, bg = ? WHERE id = ?",
      x.name !== undefined ? clean(x.name, 60) || cur.name : cur.name, x.fit !== undefined ? cleanFit(x.fit) : cur.fit, x.bg !== undefined ? cleanBg(x.bg) : cur.bg, id);
    return this.sql.exec("SELECT * FROM images WHERE id = ?", id).one();
  }
  deleteImage(id) {
    this.sql.exec("DELETE FROM placements WHERE image_id = ?", id);
    return this.sql.exec("DELETE FROM images WHERE id = ?", id).rowsWritten > 0;
  }
  // Placements: scope "default:<track>" for everyone, "race:<CODE>" was for the old circuit (no longer used).
  // A race can also say "-" for a spot: keep the text board there even if the default has a picture.
  getPlacements(scope) {
    return Object.fromEntries(this.sql.exec("SELECT spot, image_id FROM placements WHERE scope = ?", scope).toArray().map((r) => [r.spot, r.image_id]));
  }
  setPlacements(scope, track, map, allowKeep = false) {
    const ids = new Set(this.sql.exec("SELECT id FROM images").toArray().map((r) => r.id));
    this.sql.exec("DELETE FROM placements WHERE scope = ?", scope);
    let n = 0;
    for (const [spot, img] of Object.entries(map && typeof map === "object" ? map : {})) {
      if (n >= 400 || !spotOk(track, spot)) continue;
      if (ids.has(img) || (allowKeep && img === "-") || (typeof img === "string" && /^\/packs\/[a-z0-9-]+\/[a-z0-9-]+\.(webp|png|jpg)$/.test(img))) { this.sql.exec("INSERT INTO placements (scope, spot, image_id) VALUES (?, ?, ?)", scope, spot, img); n++; }
    }
    return this.getPlacements(scope);
  }
  clearPlacements(scope) { this.sql.exec("DELETE FROM placements WHERE scope = ?", scope); }
  // What the game shows: { lekki: { spot: {url, fit, bg} } }. A template can also point at a picture that ships with the
  // game ("/packs/…" files), so the topic packs need no uploads.
  imageMap() { return new Map(this.sql.exec("SELECT id, fit, bg FROM images").toArray().map((r) => [r.id, { url: "/api/media/" + r.id, fit: r.fit, bg: r.bg }])); }
  resolveRef(imgs, ref) {
    if (imgs.has(ref)) return imgs.get(ref);
    if (typeof ref === "string" && /^\/packs\/[a-z0-9-]+\/[a-z0-9-]+\.(webp|png|jpg)$/.test(ref)) return { url: ref, fit: "fill", bg: "#ffffff" };
    return null;
  }
  billboards(code, topicId) {
    const imgs = this.imageMap(), out = {};
    const topic = topicId ? this.sql.exec("SELECT data FROM board_templates WHERE id = ? AND topic = 1", topicId).toArray()[0] : null;
    const tdata = topic ? parseRefs(topic.data) : null;
    for (const track of Object.keys(TRACKS)) {
      const m = tdata ? { ...(tdata[track] || {}) } : { ...this.getPlacements("default:" + track) };
      out[track] = Object.fromEntries(Object.entries(m).map(([spot, ref]) => [spot, this.resolveRef(imgs, ref)]).filter(([, v]) => v));
    }
    return out;
  }

  // ── billboard templates: a whole set of board pictures saved under a name, put up again with one click ──
  // A template marked as a topic also carries questions; solo players and group links can pick a topic.
  listTemplates() {
    return this.sql.exec("SELECT id, name, data, topic, questions, created_at, updated_at FROM board_templates ORDER BY topic DESC, ord, created_at").toArray()
      .map((r) => { const d = parseRefs(r.data); return { id: r.id, name: r.name, topic: !!r.topic, boards: Object.values(d).reduce((n, m) => n + Object.keys(m || {}).length, 0), data: d, questions: JSON.parse(r.questions || "[]"), created_at: r.created_at, updated_at: r.updated_at }; });
  }
  templateFromCurrent() { return Object.fromEntries(Object.keys(TRACKS).map((t) => [t, this.getPlacements("default:" + t)])); }
  saveTemplate(x) {
    if (this.sql.exec("SELECT COUNT(*) AS n FROM board_templates").one().n >= 60 && !x.id) return { error: "You have 60 templates already. Delete one first." };
    const name = clean(x.name, 60); if (!name) return { error: "Give the template a name." };
    const cur = x.id ? this.sql.exec("SELECT * FROM board_templates WHERE id = ?", x.id).toArray()[0] : null;
    if (x.id && !cur) return { error: "That template is gone." };
    const id = cur?.id || rid(10);
    let data = cur ? cur.data : JSON.stringify(this.templateFromCurrent());
    if (x.fromCurrent) data = JSON.stringify(this.templateFromCurrent());
    else if (x.data && typeof x.data === "object") { const d = {}; for (const t of Object.keys(TRACKS)) { d[t] = {}; for (const [spot, ref] of Object.entries(x.data[t] || {})) if (spotOk(t, spot) && typeof ref === "string" && ref.length < 120) d[t][spot] = ref; } data = JSON.stringify(d); }
    const topic = x.topic !== undefined ? (x.topic ? 1 : 0) : cur?.topic || 0;
    const questions = x.questions !== undefined ? JSON.stringify(cleanTopicQs(x.questions)) : cur?.questions || "[]";
    this.sql.exec("INSERT OR REPLACE INTO board_templates (id, name, data, topic, questions, ord, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      id, name, data, topic, questions, cur?.ord ?? 999, cur?.created_at || now(), now());
    return { template: this.listTemplates().find((t) => t.id === id) };
  }
  // Put a template's pictures up as the boards everyone sees.
  applyTemplate(id) {
    const r = this.sql.exec("SELECT data FROM board_templates WHERE id = ?", id).toArray()[0];
    if (!r) return null;
    const d = parseRefs(r.data);
    for (const t of Object.keys(TRACKS)) {
      this.sql.exec("DELETE FROM placements WHERE scope = ?", "default:" + t);
      for (const [spot, ref] of Object.entries(d[t] || {})) if (spotOk(t, spot)) this.sql.exec("INSERT INTO placements (scope, spot, image_id) VALUES (?, ?, ?)", "default:" + t, spot, ref);
    }
    this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('active_template', ?)", id);
    return { ok: true, placements: this.getPlacements("default:lekki") };
  }
  activeTemplate() { return this.sql.exec("SELECT v FROM meta WHERE k = 'active_template'").toArray()[0]?.v || null; }
  deleteTemplate(id) { return this.sql.exec("DELETE FROM board_templates WHERE id = ?", id).rowsWritten > 0; }
  topics() { return this.sql.exec("SELECT id, name FROM board_templates WHERE topic = 1 ORDER BY ord, created_at").toArray(); }
  topicQuestions(id) { const r = this.sql.exec("SELECT questions FROM board_templates WHERE id = ? AND topic = 1", id).toArray()[0]; return r ? JSON.parse(r.questions || "[]") : null; }
  // A topic for a game: "none", a topic id, or anything else = one at random.
  pickTopic(want) {
    const list = this.topics(); if (!list.length || want === "none") return null;
    return list.find((t) => t.id === want) || list[Math.floor(Math.random() * list.length)];
  }

  topicData(want) {
    const t = this.pickTopic(want), over = this.overLimit();
    return { topic: t ? { id: t.id, name: t.name, questions: this.topicQuestions(t.id) } : null, billboards: over ? {} : this.billboards(null, t?.id) };
  }

  // ── group links made from the game page (not the admin site) ──
  // One link per person (their browser's id); a few new links an hour per address; at most LINK_MAX links at once.
  // A link not used for LINK_DAYS days is deleted by its room.
  linkFor(owner) { return this.sql.exec("SELECT * FROM links WHERE owner = ? AND last_used > ?", owner, now() - LINK_DAYS * 864e5).toArray()[0] || null; }
  canMakeLink(ip) {
    this.sql.exec("DELETE FROM links WHERE last_used < ?", now() - LINK_DAYS * 864e5);
    if (this.overLimit()) return "Today's free capacity has been used up. Group play opens again at 1:00 am Lagos time.";
    if (this.sql.exec("SELECT COUNT(*) AS n FROM links").one().n >= LINK_MAX) return "There are too many group links right now. Please try again later or play solo.";
    if (ip && this.sql.exec("SELECT COUNT(*) AS n FROM links WHERE ip = ? AND created_at > ?", ip, now() - 3600e3).one().n >= LINK_IP_HOUR) return "Too many links made from here in the last hour. Please try again later.";
    return null;
  }
  addLink(x) { this.sql.exec("INSERT OR REPLACE INTO links (code, owner, host_key, ip, cap, topic, created_at, last_used) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", x.code, x.owner, x.hostKey || null, x.ip || null, x.cap, x.topic || null, now(), now()); }
  updateLink(code, x) { const r = this.sql.exec("SELECT * FROM links WHERE code = ?", code).toArray()[0]; if (!r) return; this.sql.exec("UPDATE links SET cap = ?, topic = ?, last_used = ? WHERE code = ?", x.cap ?? r.cap, x.topic !== undefined ? x.topic || null : r.topic, now(), code); }
  touchLink(code) { this.sql.exec("UPDATE links SET last_used = ? WHERE code = ?", now(), code); }
  dropLink(code) { this.sql.exec("DELETE FROM links WHERE code = ?", code); }
  linkTopic(code) { return this.sql.exec("SELECT topic FROM links WHERE code = ?", code).toArray()[0]?.topic || null; }

  // ── a group race starting: reserve what it will cost from today's limit ──
  // Races made in the admin site always start (they are counted); a race from a group link doesn't start once the
  // day's limit is reached.
  overLimit() { return (this.sql.exec("SELECT n FROM usage WHERE day = ?", today()).toArray()[0]?.n || 0) >= this.usageLimit(); }
  reserveRace(drivers, length, managed) {
    if (!managed && this.overLimit()) return { ok: false, message: "Today's free capacity has been used up, so group races are paused. They open again at 1:00 am Lagos time (midnight UTC). Solo play still works." };
    this.addUsage(raceCost(drivers, length));
    return { ok: true };
  }

  // ── stored files when there is no R2 bucket (the public copy): pictures and songs in parts of up to 1.5 MB ──
  blobPut(k, bytes, type) {
    this.sql.exec("DELETE FROM blobs WHERE k = ?", k);
    const b = new Uint8Array(bytes), P = 1536 * 1024;
    for (let i = 0, part = 0; i < b.length || part === 0; i += P, part++) this.sql.exec("INSERT INTO blobs (k, part, data, type, size) VALUES (?, ?, ?, ?, ?)", k, part, b.slice(i, i + P), type, b.length);
    return true;
  }
  blobHead(k) { const r = this.sql.exec("SELECT type, size FROM blobs WHERE k = ? AND part = 0", k).toArray()[0]; return r ? { type: r.type, size: r.size } : null; }
  blobGet(k, offset = 0, length = Infinity) {
    const h = this.blobHead(k); if (!h) return null;
    const end = Math.min(h.size, offset + length), P = 1536 * 1024, out = new Uint8Array(Math.max(0, end - offset));
    for (let part = Math.floor(offset / P); part * P < end; part++) {
      const d = new Uint8Array(this.sql.exec("SELECT data FROM blobs WHERE k = ? AND part = ?", k, part).one().data), base = part * P;
      const a = Math.max(offset, base), z = Math.min(end, base + d.length);
      out.set(d.subarray(a - base, z - base), a - offset);
    }
    return { type: h.type, size: h.size, data: out.buffer };
  }
  blobDelete(k) { this.sql.exec("DELETE FROM blobs WHERE k = ?", k); return true; }

  // ── cars ──
  cars() {
    const rows = new Map(this.sql.exec("SELECT * FROM cars").toArray().map((r) => [r.id, r]));
    return Object.fromEntries(CAR_IDS.filter((id) => !EDITION.cars || EDITION.cars.includes(id)).map((id) => [id, { label: rows.get(id)?.label || DEFAULT_CAR_LABELS[id].label, model: rows.get(id)?.model || DEFAULT_CAR_LABELS[id].model }]));
  }
  setCars(map) {
    for (const id of CAR_IDS) {
      const v = map?.[id];
      if (!v) continue;
      const label = clean(v.label, 28) || DEFAULT_CAR_LABELS[id].label, model = clean(v.model, 40) || DEFAULT_CAR_LABELS[id].model;
      this.sql.exec("INSERT OR REPLACE INTO cars (id, label, model) VALUES (?, ?, ?)", id, label, model);
    }
    return this.cars();
  }
}

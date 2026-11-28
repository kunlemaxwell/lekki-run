// Lekki Run — multiplayer server.
// One Durable Object per room (Room) relays car positions and runs the race phases.
// One singleton Durable Object (Lobby) keeps the list of public rooms.
import { DurableObject } from "cloudflare:workers";
import { Admin, GROUP_MAX, LINK_DAYS, catKey, sha256, newKey, cleanRaceSettings, imageType, newImageId, CAR_IDS, BLOCKERS, LENGTHS, CAP_MIN, CAP_MAX, CAP_DEFAULT, IMAGE_MAX_BYTES, TRACKS, audioType, SONG_MAX_BYTES } from "./admin.js";
import { DEFAULT_QUESTIONS } from "../public/lofi/questions.js";
import { scorePlayer, rank, cleanEv, emptyEv } from "../public/lofi/score.js";
export { Admin };

const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const MAX_PLAYERS = 40;
const TICK_MS = 66; // ~15 snapshots per second
const COUNTDOWN_MS = 4000;
const FINISH_GRACE_MS = 150000; // with no time limit: after the first car finishes, others get 2.5 minutes (4 on the long route)
const LONG_GRACE_MS = 240000;
const MAX_RACE_MS = 30 * 60 * 1000;
// Longest a race can run, pauses included, so a game left open in a browser doesn't run on (minutes, by length).
// An admin race uses its own time limit when one is set in the admin site.
export const RACE_LIMIT_MIN = { short: 8, medium: 8, full: 12, long: 18 };
const CARS = CAR_IDS;
const DEFAULT_CAR = "audi";
const SPACINGS = [350, 500, 750, 1000, 1500, 2000];
const DEFAULT_SETTINGS = { every: 1000, curve: true, lights: true, items: true };
const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] >>> 1;

function cleanSettings(s) {
  s = s && typeof s === "object" ? s : {};
  return {
    every: SPACINGS.includes(+s.every) ? +s.every : DEFAULT_SETTINGS.every,
    curve: s.curve !== false,
    lights: s.lights !== false,
    items: s.items !== false,
  };
}
// Same limits as public/lofi/questions.js
function cleanQuestions(list) {
  return (Array.isArray(list) ? list : [])
    .map((x) => ({ q: clean(x?.q, 140), a: clean(x?.a, 60), wrong: (Array.isArray(x?.wrong) ? x.wrong : []).map((w) => clean(w, 60)).filter(Boolean).slice(0, 6), cat: catKey(x?.cat) }))
    .filter((x) => x.q && x.a && x.wrong.length)
    .slice(0, 80);
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const clean = (s, max) =>
  String(s ?? "")
    .replace(/[\u0000-\u001f<>]/g, "")
    .trim()
    .slice(0, max);

const randomCode = (n = 5) => {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(b, (x) => CODE_CHARS[x % CODE_CHARS.length]).join("");
};

// Requests are counted per day for the daily limit. Each copy of the Worker adds up its own count and hands it to the
// Admin store every 20 requests or 30 seconds, so counting costs about one extra request in twenty.
let pend = 0, pendAt = Date.now();
const takePend = () => { const n = pend; pend = 0; pendAt = Date.now(); return n; };
function countRequest(env, ctx) {
  pend++;
  if ((pend >= 20 || Date.now() - pendAt > 30000) && ctx?.waitUntil) { const n = takePend(); ctx.waitUntil(env.ADMIN.get(env.ADMIN.idFromName("admin")).addUsage(n).catch(() => {})); }
}

// Pictures and songs live in R2 when the copy has a bucket; without one (the public copy on a free account with no R2)
// they are kept in the admin store's database, in parts. Same calls either way.
function mediaOf(env) {
  if (env.MEDIA) return env.MEDIA;
  const admin = env.ADMIN.get(env.ADMIN.idFromName("admin"));
  return {
    async head(k) { const h = await admin.blobHead(k); return h && { size: h.size, httpMetadata: { contentType: h.type } }; },
    async get(k, o) { const r = await admin.blobGet(k, o?.range?.offset || 0, o?.range?.length ?? Infinity); return r && { body: new Uint8Array(r.data), size: r.size, httpMetadata: { contentType: r.type } }; },
    async put(k, bytes, o) { return admin.blobPut(k, bytes, o?.httpMetadata?.contentType || "application/octet-stream"); },
    async delete(k) { return admin.blobDelete(k); },
  };
}

export default {
  async fetch(request, env, ctx) {
    env = { ...env, MEDIA: mediaOf(env) };
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean); // ["api","rooms",code,"ws"]

    if (parts[0] !== "api") return env.ASSETS.fetch(request); // game files: free and not counted by Cloudflare
    // A game page opening: pictures, music, car names and score labels in one request. A solo game (no link to an admin
    // race in ?room=) gets music and pictures only while today's count is under the daily limit.
    if (parts[1] === "start" && parts.length === 2) {
      pend++;
      const admin = env.ADMIN.get(env.ADMIN.idFromName("admin"));
      const code = (url.searchParams.get("room") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || null;
      return json(await admin.gameStart(takePend(), code, clean(url.searchParams.get("topic"), 20) || "random"));
    }
    countRequest(env, ctx);
    if (parts[1] === "admin") return adminApi(request, env, parts.slice(2));
    // Billboard pictures: served from R2 with the type we detected at upload, and no way to run as a page.
    if (parts[1] === "media" && parts.length === 3) {
      const id = parts[2];
      if (!/^[a-z0-9]{12}$/.test(id) || !env.MEDIA) return json({ error: "Not found" }, 404);
      const obj = await env.MEDIA.get("img/" + id);
      if (!obj) return json({ error: "Not found" }, 404);
      const type = obj.httpMetadata?.contentType;
      if (!["image/png", "image/jpeg", "image/webp"].includes(type)) return json({ error: "Not found" }, 404);
      return new Response(obj.body, { headers: {
        "content-type": type, "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox", "content-disposition": "inline", "cross-origin-resource-policy": "same-origin",
      } });
    }
    // Race music: the playlist, and each song (with byte ranges, which Safari needs to play audio).
    if (parts[1] === "playlist" && parts.length === 2) {
      const admin = env.ADMIN.get(env.ADMIN.idFromName("admin"));
      return new Response(JSON.stringify({ songs: await admin.playlist() }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }
    if (parts[1] === "song" && parts.length === 3) {
      const id = parts[2];
      if (!/^[a-z0-9]{12}$/.test(id) || !env.MEDIA) return json({ error: "Not found" }, 404);
      const head = await env.MEDIA.head("song/" + id);
      if (!head) return json({ error: "Not found" }, 404);
      const size = head.size, type = head.httpMetadata?.contentType || "audio/mpeg";
      const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") || "");
      let start = 0, end = size - 1;
      if (m && (m[1] || m[2])) { if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], size - 1); } else start = Math.max(0, size - +m[2]); }
      if (start > end || start >= size) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
      const obj = await env.MEDIA.get("song/" + id, { range: { offset: start, length: end - start + 1 } });
      const h = { "content-type": type, "accept-ranges": "bytes", "content-length": String(end - start + 1), "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin" };
      if (m) h["content-range"] = `bytes ${start}-${end}/${size}`;
      return new Response(obj.body, { status: m ? 206 : 200, headers: h });
    }
    // Where the admin put pictures: the defaults, or a race's own choices (?room=CODE).
    if (parts[1] === "billboards" && parts.length === 2) {
      const admin = env.ADMIN.get(env.ADMIN.idFromName("admin"));
      const code = (url.searchParams.get("room") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || null;
      return new Response(JSON.stringify(await admin.billboards(code)), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }
    // A solo player picking another trivia topic: its questions and boards ("none" = no questions, the usual boards).
    if (parts[1] === "topic" && parts.length === 3) {
      const admin = env.ADMIN.get(env.ADMIN.idFromName("admin"));
      return json(await admin.topicData(clean(decodeURIComponent(parts[2]), 20)));
    }
    if (parts[1] === "categories" && parts.length === 2) { // names for the score categories on the leaderboard
      const admin = env.ADMIN.get(env.ADMIN.idFromName("admin"));
      return json({ labels: await admin.catLabels() });
    }
    // A solo race ending (or left part way): one short report for the play stats in the admin site.
    if (parts[1] === "plays" && parts.length === 2 && request.method === "POST") {
      let b = {}; try { b = await request.json(); } catch {}
      const admin = env.ADMIN.get(env.ADMIN.idFromName("admin"));
      const secs = Math.max(0, Math.min(7200, Number(b.secs) || 0)), pid = clean(b.pid, 40);
      await admin.addPlays([{ mode: "solo", at: Date.now() - secs * 1000, dev: b.dev, secs, progress: b.progress, done: !!b.done, players: 1 + Math.max(0, Math.min(10, parseInt(b.bots) || 0)), len: b.len, name: b.name, who: pid ? (await sha256(pid)).slice(0, 12) : "" }]);
      await admin.addUsage(1);
      return new Response(null, { status: 204 });
    }
    if (parts[1] === "cars" && parts.length === 2) {
      const admin = env.ADMIN.get(env.ADMIN.idFromName("admin"));
      return json({ cars: await admin.cars() });
    }

    const lobby = env.LOBBY.get(env.LOBBY.idFromName("lobby"));

    if (parts[1] === "rooms" && parts.length === 2) {
      if (request.method === "GET") return json({ rooms: await lobby.list() });
      if (request.method === "POST") {
        let body = {};
        try { body = await request.json(); } catch {}
        const admin = env.ADMIN.get(env.ADMIN.idFromName("admin"));
        const key = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
        const ownerHash = env.ADMIN_OWNER_KEY ? await sha256(env.ADMIN_OWNER_KEY) : null;
        const isAdmin = /^[0-9a-f]{32,64}$/.test(key) && !!(await admin.auth(await sha256(key), ownerHash));
        // A group link from the game page: up to GROUP_MAX players, one link per person, kept while it's used.
        const owner = clean(body.owner, 40);
        if (!isAdmin && !/^[a-z0-9-]{16,40}$/i.test(owner)) return json({ error: "Missing your browser id." }, 400);
        const linkMax = await admin.linkCap(), cap = Math.max(2, Math.min(linkMax, parseInt(body.cap) || linkMax));
        const laps = Math.min(3, Math.max(1, parseInt(body.laps) || 3));
        if (!isAdmin) {
          const had = await admin.linkFor(owner);
          if (had) {
            const info = await env.ROOM.get(env.ROOM.idFromName(had.code)).info();
            if (info) return json({ code: had.code, hostKey: had.host_key || undefined, existing: true, cap: info.cap });
            await admin.dropLink(had.code);
          }
          const why = await admin.canMakeLink(request.headers.get("cf-connecting-ip") || "");
          if (why) return json({ error: why }, 429);
        }
        const topic = await admin.pickTopic(clean(body.topic, 20) || "none");
        const qs = topic ? (await admin.topicQuestions(topic.id)) || [] : [];
        const name = clean(body.name, 40) || (isAdmin ? "Group race" : "Group race");
        const hostKey = crypto.randomUUID();
        for (let i = 0; i < 6; i++) {
          const code = randomCode();
          const ok = await env.ROOM.get(env.ROOM.idFromName(code)).init({ code, name, laps, isPublic: false, hostKey, cap: isAdmin ? MAX_PLAYERS : cap, link: !isAdmin, questions: cleanQuestions(qs), noQuiz: !topic && !isAdmin && body.topic === "none", topicName: topic?.name || "" });
          if (ok) {
            if (!isAdmin) await admin.addLink({ code, owner, ip: request.headers.get("cf-connecting-ip") || "", cap, topic: topic?.id || null, hostKey });
            return json({ code, hostKey, cap, topic: topic ? { id: topic.id, name: topic.name } : null });
          }
        }
        return json({ error: "Could not create a room, please try again." }, 500);
      }
      return json({ error: "Method not allowed" }, 405);
    }

    if (parts[1] === "rooms" && parts[2]) {
      const code = parts[2].toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
      const stub = env.ROOM.get(env.ROOM.idFromName(code));
      // The person who made a group link changes it on the same link: players (2 to GROUP_MAX) and the topic.
      if (parts[3] === "settings" && request.method === "POST") {
        let body = {}; try { body = await request.json(); } catch {}
        const admin = env.ADMIN.get(env.ADMIN.idFromName("admin"));
        const linkMax = await admin.linkCap(), cap = body.cap !== undefined ? Math.max(2, Math.min(linkMax, parseInt(body.cap) || linkMax)) : undefined;
        let topicPatch;
        if (body.topic !== undefined) { const t = await admin.pickTopic(clean(body.topic, 20) || "none"); topicPatch = { topic: t, questions: t ? cleanQuestions((await admin.topicQuestions(t.id)) || []) : [], noQuiz: body.topic === "none" }; }
        const r = await stub.linkUpdate(clean(body.hostKey, 60), { cap, ...(topicPatch ? { questions: topicPatch.questions, noQuiz: topicPatch.noQuiz, topicName: topicPatch.topic?.name || "" } : {}) });
        if (r.error) return json(r, 403);
        await admin.updateLink(code, { cap, topic: topicPatch ? topicPatch.topic?.id || "" : undefined });
        return json(r);
      }
      if (parts[3] === "ws") {
        if (request.headers.get("Upgrade") !== "websocket")
          return json({ error: "Expected a WebSocket" }, 426);
        return stub.fetch(request);
      }
      const info = await stub.info();
      return info ? json(info) : json({ error: "Room not found" }, 404);
    }

    return json({ error: "Not found" }, 404);
  },
};

// ───────────────────────────── Admin API ─────────────────────────────
// Every /api/admin route goes through this one check: the private link's key, sent as a Bearer token.
const toRoomQuestions = (list) => list.map((x) => ({ q: x.q, a: x.answers[x.correct], wrong: x.answers.filter((_, i) => i !== x.correct), cat: catKey(x.category) }));
async function adminApi(request, env, parts) {
  const admin = env.ADMIN.get(env.ADMIN.idFromName("admin"));
  const key = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!/^[0-9a-f]{32,64}$/.test(key)) return json({ error: "This admin link is not valid." }, 401);
  const ownerHash = env.ADMIN_OWNER_KEY ? await sha256(env.ADMIN_OWNER_KEY) : null;
  const me = await admin.auth(await sha256(key), ownerHash);
  if (!me) return json({ error: "This admin link is not valid or has been deleted." }, 401);
  const method = request.method;
  const [res, id, action] = parts;
  // Picture upload: the body is the file itself; details come in the query string.
  if (res === "images" && method === "POST" && !id) {
    if (!env.MEDIA) return json({ error: "Picture storage isn't set up." }, 500);
    const len = parseInt(request.headers.get("content-length") || "0");
    if (len > IMAGE_MAX_BYTES) return json({ error: "That picture is too big (3 MB at most)." }, 413);
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > IMAGE_MAX_BYTES) return json({ error: "That picture is too big (3 MB at most)." }, 413);
    const type = imageType(bytes);
    if (!type) return json({ error: "Only PNG, JPEG or WebP pictures can be used." }, 415);
    if (!(await admin.canAddImage())) return json({ error: "The picture library is full (200). Delete some first." }, 400);
    const q = new URL(request.url).searchParams;
    // File first, then the library entry, so a failed upload never leaves a broken picture in the list.
    const newId = newImageId();
    await env.MEDIA.put("img/" + newId, bytes, { httpMetadata: { contentType: type } });
    await admin.addImage({ id: newId, name: q.get("name"), w: q.get("w"), h: q.get("h"), fit: q.get("fit"), bg: q.get("bg"), type, size: bytes.byteLength, by: me.name });
    return json({ id: newId, url: "/api/media/" + newId });
  }
  // Song upload: same as pictures, the body is the file.
  if (res === "songs" && method === "POST" && !id) {
    if (!env.MEDIA) return json({ error: "Song storage isn't set up." }, 500);
    const len = parseInt(request.headers.get("content-length") || "0");
    if (len > SONG_MAX_BYTES) return json({ error: "That song is too big (20 MB at most)." }, 413);
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > SONG_MAX_BYTES) return json({ error: "That song is too big (20 MB at most)." }, 413);
    const type = audioType(bytes);
    if (!type) return json({ error: "Only MP3, M4A/AAC, OGG, WAV or FLAC songs can be used." }, 415);
    if (!(await admin.canAddSong())) return json({ error: "The playlist is full (60 songs). Delete some first." }, 400);
    const newId = newImageId();
    await env.MEDIA.put("song/" + newId, bytes, { httpMetadata: { contentType: type } });
    await admin.addSong({ id: newId, name: new URL(request.url).searchParams.get("name"), type, size: bytes.byteLength, by: me.name });
    return json({ id: newId });
  }
  let body = {};
  if (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") { try { body = await request.json(); } catch {} }
  const roomOf = (code) => env.ROOM.get(env.ROOM.idFromName(code));
  // A race keeps its own copy of its questions, so a running race never changes under the drivers. Bring that copy up to
  // date with the question bank (edited wording; deleted questions dropped). The room refuses while a race is running.
  const syncQuestions = async (race, bank) => {
    const byId = new Map((bank || (await admin.listQuestions())).map((q) => [q.id, q]));
    const picked = race.question_ids.map((i) => byId.get(i)).filter(Boolean);
    if (picked.length !== race.question_ids.length) await admin.updateRace(race.code, { questionIds: picked.map((q) => q.id), questionCount: picked.length });
    if (picked.length) await roomOf(race.code).adminUpdate({ questions: toRoomQuestions(picked) });
    return picked;
  };
  const syncAll = async (id) => { const bank = await admin.listQuestions(); for (const r of await admin.listRaces()) if (r.question_ids.includes(id)) await syncQuestions(r, bank).catch(() => {}); };

  if (res === "usage") {
    if (method === "GET") return json(await admin.usage());
    if (method === "PUT") { if (body.linkCap !== undefined) return json(await admin.setLinkCap(body.linkCap)); return json(await admin.setUsageLimit(body.limit)); }
  }
  // Billboard templates: GET list, POST save (new, or {id} to update; fromCurrent = the boards as they are now),
  // POST templates/:id/apply puts it up for everyone, DELETE removes it (the pictures stay in the library).
  if (res === "plays" && method === "DELETE") { if (!me.owner) return json({ error: "Only the owner can delete plays." }, 403); return json(await admin.deletePlays(body.ids)); }
  if (res === "plays" && method === "GET") return json(await admin.playStats(new URL(request.url).searchParams.get("days")));
  if (res === "templates") {
    if (method === "GET" && !id) return json({ templates: await admin.listTemplates(), active: await admin.activeTemplate(), groupMax: await admin.linkCap() });
    if (method === "POST" && !id) { const r = await admin.saveTemplate(body); return json(r, r.error ? 400 : 200); }
    if (method === "PATCH" && id) { const r = await admin.saveTemplate({ ...body, id }); return json(r, r.error ? 400 : 200); }
    if (method === "POST" && id && action === "apply") { const r = await admin.applyTemplate(id); return r ? json(r) : json({ error: "That template is gone." }, 404); }
    if (method === "DELETE" && id) return json({ ok: await admin.deleteTemplate(id) });
  }
  if (res === "me") return json({ me, options: { lengths: LENGTHS, blockers: BLOCKERS, capMin: CAP_MIN, capMax: CAP_MAX, capDefault: CAP_DEFAULT, cars: CAR_IDS } });

  if (res === "admins") {
    if (method === "GET" && !id) return json({ admins: await admin.listAdmins() });
    if (method === "POST" && !id) {
      const k = newKey();
      const newId = await admin.addAdmin(body.name, await sha256(k), me.name);
      return json({ id: newId, key: k }); // shown once; only the hash is kept
    }
    if (method === "DELETE" && id) {
      if (!me.owner) return json({ error: "Only the owner can remove admins." }, 403);
      return json({ ok: await admin.removeAdmin(id) });
    }
  }

  if (res === "categories") {
    if (method === "GET") return json({ labels: await admin.catLabels() });
    if (method === "PUT") return json({ labels: await admin.setCatLabels(body.labels) });
  }
  if (res === "questions") {
    if (method === "GET" && !id) return json({ questions: await admin.listQuestions() });
    if (method === "POST" && id === "seed") {
      const list = DEFAULT_QUESTIONS.map((x) => ({ q: x.q, answers: [x.a, ...x.wrong].slice(0, 3), correct: 0, category: x.cat }));
      return json(await admin.seedQuestions(list));
    }
    if (method === "POST" && !id) { const r = await admin.saveQuestion(body); return json(r, r.error ? 400 : 200); }
    if (method === "PUT" && id) { const r = await admin.saveQuestion(body, id); if (!r.error) await syncAll(id); return json(r, r.error ? 400 : 200); }
    if (method === "DELETE" && id) { const ok = await admin.deleteQuestion(id); if (ok) await syncAll(id); return json({ ok }); }
  }

  if (res === "playlist") {
    if (method === "GET") return json({ items: await admin.listPlaylist() });
    if (method === "PUT") return json({ items: await admin.setPlaylist(body.items) });
  }
  if (res === "songs") {
    if (method === "GET" && !id) return json({ songs: await admin.listSongs() });
    if (method === "PUT" && id === "order") return json({ songs: await admin.orderSongs(body.ids) });
    if (method === "PATCH" && id) { const x = await admin.updateSong(id, body); return x ? json({ song: x }) : json({ error: "Song not found." }, 404); }
    if (method === "DELETE" && id) { const ok = await admin.deleteSong(id); if (ok) await env.MEDIA?.delete("song/" + id); return json({ ok }); }
  }
  if (res === "images") {
    if (method === "GET" && !id) return json({ images: await admin.listImages() });
    if (method === "PATCH" && id) { const r = await admin.updateImage(id, body); return r ? json({ image: r }) : json({ error: "Picture not found." }, 404); }
    if (method === "DELETE" && id) {
      const ok = await admin.deleteImage(id);
      if (ok && env.MEDIA) await env.MEDIA.delete("img/" + id);
      return json({ ok }, ok ? 200 : 404);
    }
  }
  if (res === "placements") {
    if (method === "GET" && !id) return json({ placements: Object.fromEntries(await Promise.all(Object.keys(TRACKS).map(async (t) => [t, await admin.getPlacements("default:" + t)]))) });
    if (method === "PUT" && id in TRACKS) return json({ placements: await admin.setPlacements("default:" + id, id, body.placements) });
  }

  if (res === "cars") {
    if (method === "GET") return json({ cars: await admin.cars() });
    if (method === "PUT") return json({ cars: await admin.setCars(body.cars) });
  }

  if (res === "runs") { // race history
    if (method === "GET" && !id) return json({ runs: await admin.listRuns((new URL(request.url).searchParams.get("code") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || null), labels: await admin.catLabels() });
    if (method === "GET" && id) { const r = await admin.getRun(id); return r ? json({ run: r, labels: await admin.catLabels() }) : json({ error: "Not found." }, 404); }
    if (method === "DELETE" && id) { if (!me.owner) return json({ error: "Only the owner can delete race history." }, 403); return json({ ok: await admin.deleteRun(id) }); }
  }
  if (res === "races") {
    const capOf = (v, d) => Math.max(CAP_MIN, Math.min(CAP_MAX, parseInt(v) || d));
    const lapsOf = (v, d) => Math.min(10, Math.max(1, parseInt(v) || d));
    if (method === "GET" && !id) {
      const list = await admin.listRaces();
      // ?status=1: each race's live state too, so the admin page refreshes with one request instead of one per race
      if (new URL(request.url).searchParams.get("status") === "1") {
        const byId = new Map((await admin.listQuestions()).map((q) => [q.id, q])), status = {};
        await Promise.all(list.map(async (r) => {
          try { const race = await admin.getRace(r.code); status[r.code] = { race: { ...race, host_key: undefined }, hostKey: race.host_key, questions: race.question_ids.map((i) => byId.get(i)).filter(Boolean), status: await roomOf(r.code).adminStatus() }; } catch { status[r.code] = null; }
        }));
        return json({ races: list, status });
      }
      return json({ races: list });
    }
    if (method === "POST" && !id) {
      const name = clean(body.name, 40) || "Group race";
      const mode = body.questionMode === "pick" ? "pick" : "random";
      const picked = await admin.pickQuestions(mode, body.questionCount, body.questionIds);
      const race = {
        name, cap: capOf(body.cap, CAP_DEFAULT), laps: lapsOf(body.laps, 3), questionMode: mode,
        questionCount: picked.length, questionIds: picked.map((q) => q.id), settings: cleanRaceSettings(body.settings), by: me.name,
      };
      const hostKey = crypto.randomUUID();
      for (let i = 0; i < 6; i++) {
        const code = randomCode();
        const ok = await roomOf(code).init({ code, name, laps: race.laps, isPublic: false, hostKey, managed: true, cap: race.cap, questions: toRoomQuestions(picked), lekki: race.settings });
        if (ok) {
          await admin.addRace({ ...race, code, hostKey });
          return json({ race: await admin.getRace(code) });
        }
      }
      return json({ error: "Could not create the race, please try again." }, 500);
    }
    const code = String(id || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
    const race = code ? await admin.getRace(code) : null;
    if (!race) return json({ error: "Race not found (only races made in the admin site are listed here)." }, 404);
    const room = roomOf(code);
    if (method === "GET" && !action) {
      const qs = await admin.listQuestions();
      const byId = new Map(qs.map((q) => [q.id, q]));
      return json({ race: { ...race, host_key: undefined }, hostKey: race.host_key, questions: race.question_ids.map((i) => byId.get(i)).filter(Boolean), status: await room.adminStatus() });
    }
    if (method === "PATCH" && !action) {
      const f = {};
      if (body.name !== undefined) f.name = clean(body.name, 40) || race.name;
      if (body.cap !== undefined) f.cap = capOf(body.cap, race.cap);
      if (body.active !== undefined) f.active = !!body.active;
      if (body.laps !== undefined) f.laps = lapsOf(body.laps, race.laps);
      if (body.settings !== undefined) f.settings = cleanRaceSettings(body.settings);
      let questions;
      if (body.questionMode !== undefined || body.questionIds !== undefined || body.questionCount !== undefined) {
        const mode = (body.questionMode ?? race.question_mode) === "pick" ? "pick" : "random";
        const picked = await admin.pickQuestions(mode, body.questionCount ?? race.question_count, body.questionIds ?? race.question_ids);
        Object.assign(f, { questionMode: mode, questionCount: picked.length, questionIds: picked.map((q) => q.id) });
        questions = toRoomQuestions(picked);
      }
      const r = await room.adminUpdate({ name: f.name, cap: f.cap, active: f.active, laps: f.laps, questions, lekki: f.settings });
      if (r?.error) return json(r, 409);
      return json({ race: { ...(await admin.updateRace(code, f)), host_key: undefined } });
    }
    if (method === "DELETE" && !action) {
      await room.adminDestroy();
      await admin.deleteRace(code);
      return json({ ok: true });
    }
    if (method === "POST" && action === "music") {
      let name = "";
      if (body.act === "play") { const x = (await admin.listSongs()).find((s) => s.id === body.songId); if (!x) return json({ error: "That song isn't in the library." }, 400); name = x.name; }
      const r = await room.adminMusic({ act: body.act, songId: body.act === "play" ? body.songId : null, name, vol: body.vol });
      return json(r, r?.error ? 400 : 200);
    }
    if (method === "POST" && ["start", "lobby", "end", "cancel"].includes(action)) {
      if (action === "start") { // ask exactly what the race has chosen, as the bank has it now
        const st = await room.adminStatus();
        if (st?.phase === "lobby" || st?.phase === "results") {
          const picked = await syncQuestions(race);
          if (!picked.length) return json({ error: "None of this race's questions are in the question bank any more. Edit the race and choose some." }, 409);
        }
      }
      const r = await room.adminCommand(action, race.laps);
      return json(r, r?.error ? 409 : 200);
    }
  }
  return json({ error: "Not found" }, 404);
}

// ───────────────────────────── Lobby ─────────────────────────────
export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.rooms = new Map();
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get("rooms");
      if (saved) this.rooms = new Map(Object.entries(saved));
    });
  }
  async save() {
    await this.ctx.storage.put("rooms", Object.fromEntries(this.rooms));
  }
  async upsert(info) {
    if (!info.isPublic) this.rooms.delete(info.code);
    else this.rooms.set(info.code, { ...info, updatedAt: Date.now() });
    await this.save();
  }
  async list() {
    const now = Date.now();
    let changed = false;
    for (const [code, r] of this.rooms) {
      const idle = now - r.updatedAt;
      // Empty rooms stay listed for 3 hours; rooms that look busy but went quiet for a day are dropped.
      if ((r.players === 0 && idle > 3 * 3600e3) || idle > 24 * 3600e3) {
        this.rooms.delete(code);
        changed = true;
      }
    }
    if (changed) await this.save();
    return [...this.rooms.values()]
      .sort((a, b) => b.players - a.players || b.createdAt - a.createdAt)
      .slice(0, 50)
      .map(({ code, name, laps, players, phase, createdAt }) => ({
        code, name, laps, players, phase, createdAt,
      }));
  }
}

// ───────────────────────────── Room ─────────────────────────────
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.cfg = null; // persisted room state
    this.live = new Map(); // playerId -> latest car state (memory only)
    this.dirty = new Set(); // players whose state changed since the last snapshot
    this.tick = null;
    ctx.blockConcurrencyWhile(async () => {
      this.cfg = (await ctx.storage.get("cfg")) || null;
      // rooms made before round 2 lack these
      if (this.cfg) {
        this.cfg.seed ??= newSeed();
        this.cfg.settings = cleanSettings(this.cfg.settings);
        this.cfg.questions ??= [];
        this.cfg.managed ??= false;
        this.cfg.cap ??= MAX_PLAYERS;
        this.cfg.active ??= true;
      }
    });
    this.fx = []; // live thrown items (memory only)
    this.fxId = 0;
  }

  // ── RPC from the Worker ──
  async init({ code, name, laps, isPublic, hostKey, managed = false, cap = MAX_PLAYERS, questions = [], lekki = null, link = false, noQuiz = false, topicName = "" }) {
    if (this.cfg) return false; // code already used
    this.cfg = {
      code, name, laps, isPublic, hostKey,
      link, noQuiz, topicName, lastUsed: Date.now(), // link = a group link made from the game page (deleted after LINK_DAYS unused)
      managed, cap, active: true, // managed = made in the admin site: admin is the only host, a driver cap, link on/off
      createdAt: Date.now(),
      phase: "lobby",
      startAt: 0,
      raceId: 0,
      raceLaps: laps,
      grid: {}, // playerId -> slot
      finished: [], // [{id,name,color,car,time}]
      firstFinishAt: 0,
      seed: newSeed(),
      settings: { ...DEFAULT_SETTINGS },
      questions, // empty = the default bank in the page
      lekki, // Lekki Run settings from the admin site (null = the game's defaults)
    };
    await this.persist();
    if (link) await this.ctx.storage.setAlarm(Date.now() + LINK_DAYS * 864e5);
    await this.updateLobby();
    return true;
  }

  async info() {
    if (!this.cfg) return null;
    const c = this.cfg;
    const drivers = this.players().length;
    return {
      code: c.code, name: c.name, laps: c.laps, phase: c.phase, players: drivers, managed: !!c.managed,
      closed: c.managed && !c.active, full: (c.managed || c.link) && c.phase === "lobby" && drivers >= c.cap, cap: c.managed || c.link ? c.cap : MAX_PLAYERS, link: !!c.link,
    };
  }

  // ── RPC from the admin API (managed rooms only) ──
  async adminStatus() {
    const c = this.cfg;
    if (!c) return null;
    if (c.managed && c.phase === "results" && c.savedRun !== c.raceId && c.finished?.[0]?.cats) { await this.saveRun(); await this.persist(); } // history save failed earlier: try again
    return {
      phase: c.phase, active: c.active, cap: c.cap, questions: c.questions.length, autoAt: c.autoAt || 0, now: Date.now(),
      players: this.players().sort((a, b) => a.joinedAt - b.joinedAt).map((p) => ({ name: p.name, car: p.car, color: p.color, driving: p.id in c.grid, host: p.host })),
      results: c.phase === "results" ? c.finished.map(({ name, time, score, cats, place }) => ({ name, time, score, cats, place })) : [],
      endAt: c.endAt || 0, endedBy: c.endedBy || null, dj: c.dj || null,
    };
  }
  async adminUpdate({ name, cap, active, laps, questions, lekki }) {
    const c = this.cfg;
    if (!c || !c.managed) return { error: "Not an admin race." };
    if (questions && c.phase !== "lobby" && c.phase !== "results") return { error: "Questions can only change before the race starts or after it ends." };
    if (name) c.name = name;
    if (cap) c.cap = cap;
    if (active !== undefined) c.active = active;
    if (laps) c.laps = laps;
    if (questions) c.questions = questions;
    if (lekki) c.lekki = lekki;
    await this.persist();
    this.broadcastRoom();
    return { ok: true };
  }
  // Music for everyone in the race, from the admin site: play a song now, next song, pause, resume, volume.
  // n counts the commands, so each browser carries out a new one once; vol (0..100) replaces the race's music setting
  // until the race goes back to the lobby (null = the race setting).
  async adminMusic({ act, songId = null, name = "", vol }) {
    const c = this.cfg;
    if (!c || !c.managed) return { error: "Not an admin race." };
    const d = c.dj || { n: 0, paused: false, vol: null, songId: null, name: "" };
    if (act === "play") Object.assign(d, { songId, name, paused: false });
    else if (act === "next") Object.assign(d, { songId: null, name: "", paused: false });
    else if (act === "pause") d.paused = true;
    else if (act === "resume") d.paused = false;
    else if (act === "vol") d.vol = vol === null ? null : Math.max(0, Math.min(100, Math.round(Number(vol) || 0)));
    else if (act === "reset") Object.assign(d, { paused: false, vol: null, songId: null, name: "" });
    else return { error: "Unknown music command." };
    d.act = act; d.n++; d.at = Date.now(); c.dj = d;
    await this.persist(); this.broadcastRoom();
    return { ok: true, dj: d };
  }
  async adminCommand(cmd, laps) {
    const c = this.cfg;
    if (!c || !c.managed) return { error: "Not an admin race." };
    const mins = Math.max(0, Math.min(60, parseInt(c.lekki?.joinMinutes) || 0));
    if (cmd === "start") {
      if (c.phase !== "lobby" && c.phase !== "results") return { error: "The race is already running." };
      if (mins > 0 && !c.autoAt) { // join timer: people can keep joining, then the race starts by itself
        if (c.phase === "results") { c.phase = "lobby"; c.grid = {}; }
        c.autoAt = Date.now() + mins * 60000;
        await this.persist();
        await this.ctx.storage.setAlarm(c.autoAt);
        this.broadcastRoom();
        this.updateLobby();
        return { ok: true, phase: c.phase, autoAt: c.autoAt };
      }
      if (!this.players().length) return { error: "Nobody has joined yet." };
      await this.startRace(laps); // no timer, or "Start now" while the timer runs
    } else if (cmd === "cancel") {
      if (!c.autoAt) return { error: "No join timer is running." };
      c.autoAt = 0;
      await this.ctx.storage.deleteAlarm();
      await this.persist();
      this.broadcastRoom();
    } else if (cmd === "end") {
      if (c.phase !== "countdown" && c.phase !== "racing") return { error: "The race is not running." };
      await this.endRace("admin");
      await this.persist();
      this.broadcastRoom();
    } else if (cmd === "lobby") {
      await this.backToLobby();
    }
    return { ok: true, phase: c.phase };
  }
  // The person who made a group link changes its players or topic (their browser keeps the link's host key).
  async linkUpdate(hostKey, { cap, questions, noQuiz, topicName }) {
    const c = this.cfg;
    if (!c || !c.link) return { error: "That link is gone." };
    if (!hostKey || hostKey !== c.hostKey) return { error: "Only the person who made this link can change it." };
    if (c.phase === "countdown" || c.phase === "racing") return { error: "Wait for this race to end first." };
    if (cap) c.cap = cap;
    if (questions) { c.questions = questions; c.noQuiz = !!noQuiz; c.topicName = topicName || ""; c.seed = newSeed(); }
    c.lastUsed = Date.now();
    await this.persist();
    this.broadcastRoom();
    return { ok: true, cap: c.cap, topicName: c.topicName, noQuiz: c.noQuiz };
  }
  async adminDestroy() {
    for (const ws of this.ctx.getWebSockets()) { try { ws.close(4001, "This race was deleted"); } catch {} }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.cfg = null;
    return true;
  }

  // ── WebSocket upgrade ──
  async fetch(request) {
    if (!this.cfg) return new Response("Room not found", { status: 404 });
    const url = new URL(request.url);
    const pid = clean(url.searchParams.get("pid"), 40) || crypto.randomUUID();
    if (this.players().length >= MAX_PLAYERS && !this.socketFor(pid))
      return new Response("Room is full", { status: 403 });
    if (this.cfg.managed && !this.socketFor(pid) && url.searchParams.get("hostKey") !== this.cfg.hostKey) {
      if (!this.cfg.active) return new Response("This race link is switched off", { status: 403 });
      // the driver cap applies in the lobby; once a race runs, newcomers can still watch
      if (this.cfg.phase === "lobby" && this.players().length >= this.cfg.cap) return new Response("This race is full", { status: 403 });
    }

    if (this.cfg.link && !this.socketFor(pid) && url.searchParams.get("hostKey") !== this.cfg.hostKey && this.cfg.phase === "lobby" && this.players().length >= this.cfg.cap)
      return new Response("This race is full", { status: 403 });
    if (this.cfg.link) { this.cfg.lastUsed = Date.now(); await this.persist(); }

    // Replace an older connection from the same tab (reconnect).
    const old = this.socketFor(pid);
    if (old) {
      try { old.close(4000, "Replaced by a new connection"); } catch {}
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const att = {
      id: pid,
      name: clean(url.searchParams.get("name"), 18) || "Driver",
      car: CARS.includes(url.searchParams.get("car")) ? url.searchParams.get("car") : DEFAULT_CAR,
      color: /^#[0-9a-f]{6}$/i.test(url.searchParams.get("color") || "") ? url.searchParams.get("color") : "#e63946",
      host: url.searchParams.get("hostKey") === this.cfg.hostKey,
      dev: ["phone", "tablet", "computer"].includes(url.searchParams.get("dev")) ? url.searchParams.get("dev") : "computer",
      v: parseInt(url.searchParams.get("v")) || 1, // game version: 2 = knows the long route
      joinedAt: old ? old.deserializeAttachment()?.joinedAt ?? Date.now() : Date.now(),
    };
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(att);
    server.send(JSON.stringify({ t: "welcome", you: pid, now: Date.now() }));
    this.broadcastRoom();
    this.updateLobby();
    this.ensureTick();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const me = ws.deserializeAttachment();
    if (!me) return;
    const c = this.cfg;

    switch (m.t) {
      case "st": {
        // car state: x, z, heading, speed, progress, boosting
        if (c.phase !== "countdown" && c.phase !== "racing") return;
        if (!(me.id in c.grid)) return;
        const n = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);
        // ts = when the driver's browser took this sample (on the shared clock). Others glide between samples by that time,
        // not by when the server happened to pass it on, so a car never seems to stop and jump. Never in the future, never backwards.
        const prev = this.live.get(me.id), now = Date.now();
        const ts = Math.max(prev ? prev[8] + 1 : 0, Math.min(now, Number.isFinite(m.ts) && m.ts > now - 5000 ? Math.round(m.ts) : now));
        this.live.set(me.id, [n(m.x), n(m.z), n(m.h), n(m.s), n(m.p), (m.b | 0) & 3, n(m.y), Math.round(n(m.sc)), ts]);
        this.dirty.add(me.id);
        if (Number.isFinite(m.fr) && c.phase === "racing") { const st = this.statOf(me.id); st.fr = Math.max(st.fr || 0, Math.min(1, m.fr)); } // how far along the route (for the time limit)
        this.ensureTick();
        break;
      }
      case "ev": { // what the player has done so far (questions per category, colleagues, slow-downs hit, boxes)
        if ((c.phase !== "racing" && c.phase !== "results") || !(me.id in c.grid)) return;
        const st = this.statOf(me.id); if (st.done && c.phase === "results") return;
        st.ev = cleanEv(m.ev, this.limits());
        if (Number.isFinite(m.fr)) st.fr = Math.max(st.fr || 0, Math.min(1, m.fr));
        await this.persist();
        break;
      }
      case "cp": { // reached a new part of the route: the order people get there counts towards speed
        if (c.phase !== "racing" || !(me.id in c.grid)) return;
        const k = parseInt(m.k); if (!(k >= 0 && k < 12)) return;
        const list = (c.cps[k] ||= []); if (!list.includes(me.id)) list.push(me.id);
        await this.persist();
        break;
      }
      case "ping":
        ws.send(JSON.stringify({ t: "pong", c: m.c, s: Date.now() }));
        break;
      case "profile": {
        me.name = clean(m.name, 18) || me.name;
        if (CARS.includes(m.car)) me.car = m.car;
        if (/^#[0-9a-f]{6}$/i.test(m.color || "")) me.color = m.color;
        ws.serializeAttachment(me);
        this.broadcastRoom();
        break;
      }
      case "settings": {
        if (me.id !== this.hostId()) return;
        if (c.managed) return; // admin races are set up in the admin site
        if (c.phase !== "lobby" && c.phase !== "results") return;
        if (m.settings) c.settings = cleanSettings(m.settings);
        if (m.questions) c.questions = cleanQuestions(m.questions);
        if (m.laps) c.laps = Math.min(10, Math.max(1, parseInt(m.laps) || c.laps));
        await this.persist();
        this.broadcastRoom();
        this.updateLobby();
        break;
      }
      case "fx": {
        // a thrown bug report or a coffee spill: relay to everyone with an id and the server time
        if (c.phase !== "racing" || !(me.id in c.grid)) return;
        const n = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);
        const now = Date.now();
        this.fx = this.fx.filter((f) => now - f.at < 60000);
        if (this.fx.filter((f) => f.owner === me.id).length >= 6) return;
        let f;
        if (m.k === "report") f = { k: "report", p0: n(m.p0), lat0: n(m.lat0), target: typeof m.target === "string" ? clean(m.target, 40) : null };
        else if (m.k === "coffee") f = { k: "coffee", x: n(m.x), z: n(m.z) };
        else return;
        Object.assign(f, { t: "fx", id: "f" + ++this.fxId, owner: me.id, at: now });
        this.fx.push(f);
        this.send(JSON.stringify(f));
        break;
      }
      case "hit": {
        const i = this.fx.findIndex((f) => f.id === m.id);
        if (i < 0) return;
        const [f] = this.fx.splice(i, 1);
        this.send(JSON.stringify({ t: "fxhit", id: f.id, k: f.k, owner: f.owner, by: me.id }));
        break;
      }
      case "start": {
        if (me.id !== this.hostId() || c.managed) return; // admin races start from the admin site only (or by their join timer)
        if (c.phase !== "lobby" && c.phase !== "results") return;
        await this.startRace(m.laps);
        break;
      }
      case "lobby": {
        if (me.id !== this.hostId() || c.managed) return;
        await this.backToLobby();
        break;
      }
      case "pause": { await this.setPause(me, m.on !== false); break; }
      case "finish": {
        if (c.phase !== "racing" || !(me.id in c.grid) || c.pausedBy) return;
        if (c.finished.some((f) => f.id === me.id)) return;
        // The finishing order and time are the server's own (arrival here), not the player's.
        const time = Math.max(1000, Date.now() - c.startAt), st = this.statOf(me.id);
        if (m.ev) st.ev = cleanEv(m.ev, this.limits());
        st.fr = 1; st.done = true;
        const score = Math.max(-100000, Math.min(100000, Math.round(Number(m.score) || 0)));
        c.finished.push({ id: me.id, name: me.name, color: me.color, car: me.car, time: Math.round(time), score });
        if (!c.firstFinishAt) {
          c.firstFinishAt = Date.now();
          if (!this.cutoffMs()) { // no time limit set: the others get a few minutes after the first one home
            c.endAt = Math.min(c.endAt || Infinity, Date.now() + (c.lekki?.length === "long" ? LONG_GRACE_MS : FINISH_GRACE_MS));
            await this.ctx.storage.setAlarm(c.endAt);
          }
        }
        await this.checkRaceOver();
        await this.persist();
        this.broadcastRoom();
        break;
      }
    }
  }

  async webSocketClose(ws) {
    const me = ws.deserializeAttachment();
    if (me && this.cfg?.pausedBy === me.id && !this.socketFor(me.id, ws)) { this.resume(); await this.persist(); } // whoever paused left: carry on
    // A driver who drops out of a running race keeps their last place on the road, so they are scored where they stopped.
    if (me && !this.socketFor(me.id, ws) && this.cfg?.phase !== "racing" && this.cfg?.phase !== "countdown") this.live.delete(me.id);
    this.broadcastRoom();
    if (this.cfg?.phase === "racing") {
      await this.checkRaceOver();
      await this.persist();
    }
    this.updateLobby();
  }
  async webSocketError(ws) {
    return this.webSocketClose(ws);
  }

  async alarm() {
    const c = this.cfg;
    if (!c) return;
    // A group link nobody has used for LINK_DAYS days is deleted (an empty room costs nothing, but links shouldn't pile up).
    if (c.link && (c.phase === "lobby" || c.phase === "results") && !c.autoAt) {
      const due = (c.lastUsed || c.createdAt) + LINK_DAYS * 864e5;
      if (Date.now() < due - 1000 || this.players().length) { await this.ctx.storage.setAlarm(Math.max(due, Date.now() + 3600e3)); return; }
      try { await this.env.ADMIN.get(this.env.ADMIN.idFromName("admin")).dropLink(c.code); } catch {}
      await this.ctx.storage.deleteAll();
      this.cfg = null;
      return;
    }
    if ((c.phase === "lobby" || c.phase === "results") && c.autoAt) {
      if (Date.now() < c.autoAt - 50) { await this.ctx.storage.setAlarm(c.autoAt); return; }
      c.autoAt = 0;
      if (this.players().length) return this.startRace(c.laps); // the join timer ran out
    } else if (c.phase === "countdown" && Date.now() >= c.startAt - 50) {
      c.phase = "racing";
      await this.ctx.storage.setAlarm(c.endAt);
    } else if (c.phase === "racing") {
      if (Date.now() < c.endAt - 50) { await this.ctx.storage.setAlarm(c.endAt); return; } // woke early: wait for the real end
      // The time limit, the few minutes after the first one home, or the race has run too long.
      await this.endRace(this.cutoffMs() && Date.now() >= c.startAt + this.cutoffMs() - 100 ? "time" : c.firstFinishAt ? "grace" : "time");
    }
    await this.persist();
    this.broadcastRoom();
    this.updateLobby();
  }

  // ── helpers ──
  async startRace(lapsIn) {
    const c = this.cfg;
    const laps = Math.min(10, Math.max(1, parseInt(lapsIn) || c.laps));
    // What this race will cost comes off today's limit; a group link's race doesn't start once the limit is reached.
    const drivers = Math.min(this.players().length, c.managed || c.link ? c.cap : MAX_PLAYERS);
    try {
      const r = await this.env.ADMIN.get(this.env.ADMIN.idFromName("admin")).reserveRace(drivers, c.managed ? c.lekki?.length || "full" : ({ 1: "short", 2: "medium", 3: "full" })[laps] || "full", !!c.managed);
      if (!r.ok) { c.autoAt = 0; this.send(JSON.stringify({ t: "notice", text: r.message })); return; }
    } catch {}
    c.seed = newSeed();
    this.fx = [];
    let racers = this.players().sort((a, b) => a.joinedAt - b.joinedAt);
    if (c.lekki?.length === "long") racers = racers.filter((p) => (p.v || 1) >= 2); // a page opened before the long route existed would drive the shorter road
    if (c.managed || c.link) racers = racers.slice(0, c.cap); // the first `cap` drivers race, anyone else watches
    c.grid = {};
    racers.forEach((p, i) => (c.grid[p.id] = i));
    c.raceLaps = laps;
    c.laps = laps;
    c.finished = [];
    c.firstFinishAt = 0;
    c.raceId += 1;
    c.phase = "countdown";
    c.autoAt = 0;
    c.startAt = Date.now() + COUNTDOWN_MS;
    c.endAt = c.startAt + (this.cutoffMs() || (RACE_LIMIT_MIN[this.raceLength()] || 30) * 60000); // the admin site's time limit, else the limit for the length
    c.hardEnd = c.endAt; // pauses never push the end past this
    c.pausedBy = null; c.pausedAt = 0; c.pausedName = "";
    c.endedBy = null;
    c.cps = []; // per part of the route: player ids in the order they got there
    c.stats = {}; // per player: what they did (ev), how far they got (fr), finished
    c.roster = Object.fromEntries(racers.map((p) => [p.id, { name: p.name, color: p.color, car: p.car, dev: p.dev || "computer" }])); // who started, even if they drop out
    this.live.clear();
    await this.persist();
    await this.ctx.storage.setAlarm(c.startAt);
    this.broadcastRoom();
    this.updateLobby();
    this.ensureTick();
  }
  async backToLobby() {
    const c = this.cfg;
    if (c.dj && (c.dj.paused || c.dj.vol !== null)) { c.dj = { ...c.dj, paused: false, vol: null, songId: null, name: "", act: "reset", n: c.dj.n + 1 }; } // a fresh race starts with the race's own music setting
    c.phase = "lobby";
    c.grid = {};
    c.autoAt = 0;
    this.live.clear();
    await this.ctx.storage.deleteAlarm();
    if (c.link) await this.ctx.storage.setAlarm(Date.now() + LINK_DAYS * 864e5);
    await this.persist();
    this.broadcastRoom();
    this.updateLobby();
  }
  async checkRaceOver() {
    const c = this.cfg;
    const racing = this.players().filter((p) => p.id in c.grid);
    const done = new Set(c.finished.map((f) => f.id));
    if (racing.length === 0 || racing.every((p) => done.has(p.id))) await this.endRace(racing.length ? "all" : "empty");
  }
  raceLength() { const c = this.cfg; return c.lekki?.length || ({ 1: "short", 2: "medium", 3: "full" })[c.raceLaps] || "full"; }
  // Pause (races made from a game link only): one player pauses for everyone; only they can carry on.
  async setPause(me, on) {
    const c = this.cfg;
    if (c.managed || c.phase !== "racing" || !(me.id in (c.grid || {}))) return;
    if (on) {
      if (c.pausedBy) return; // someone else has already paused
      c.pausedBy = me.id; c.pausedName = me.name; c.pausedAt = Date.now();
    } else {
      if (!c.pausedBy || (c.pausedBy !== me.id && this.socketFor(c.pausedBy))) return; // only the one who paused (unless they left)
      this.resume();
    }
    await this.persist(); this.broadcastRoom();
  }
  resume() {
    const c = this.cfg; if (!c.pausedBy) return;
    const d = Math.max(0, Date.now() - c.pausedAt);
    c.startAt += d; // race times leave the pause out
    c.endAt = Math.min((c.endAt || c.hardEnd) + d, c.hardEnd || Infinity);
    c.pausedBy = null; c.pausedAt = 0; c.pausedName = "";
    this.ctx.storage.setAlarm(c.endAt);
  }
  cutoffMs() { const m = parseInt(this.cfg?.lekki?.cutoffMin) || 0; return m > 0 ? m * 60000 : 0; }
  limits() { const l = this.cfg?.lekki; return { questions: Math.max(1, this.cfg?.questions?.length || 14), picks: l?.pickups === false ? 0 : (l?.colleagues?.length ?? 8), haz: 60 }; }
  statOf(id) { const c = this.cfg; c.stats ||= {}; return (c.stats[id] ||= { ev: emptyEv(), fr: 0, done: false }); }
  // Everyone who started, scored: finishers by the order they got home, the rest by how far they got.
  scoreRace() {
    const c = this.cfg, roster = c.roster || {}, ids = new Set([...Object.keys(c.grid || {}), ...Object.keys(roster)]);
    const order = c.finished.map((f) => f.id), live = (id) => this.live.get(id);
    const list = [...ids].map((id) => {
      const st = c.stats?.[id] || { ev: emptyEv(), fr: 0 }, who = roster[id] || this.players().find((p) => p.id === id) || { name: "Driver", color: "#888888", car: DEFAULT_CAR };
      const place = order.indexOf(id) + 1, fin = c.finished.find((f) => f.id === id);
      const progress = place ? 1 : Math.max(st.fr || 0, 0);
      const cps = (c.cps || []).map((l) => (l ? l.indexOf(id) + 1 : 0)).filter((r) => r > 0);
      return { id, name: who.name, color: who.color, car: who.car, place, time: fin ? fin.time : null, progress, cps, s: scorePlayer({ place, progress, cps, ev: st.ev }), p: live(id)?.[4] ?? 0 };
    });
    return rank(list).map((x, k) => ({ id: x.id, name: x.name, color: x.color, car: x.car, rank: k + 1, place: x.place, time: x.time, progress: Math.round(x.progress * 1000) / 1000,
      score: x.s.total, cats: { speed: x.s.speed, team: x.s.team, values: x.s.values, know: x.s.know }, detail: { finishPts: x.s.finishPts, cpPts: x.s.cpPts, clean: x.s.clean, cps: x.cps, ev: x.s.ev } }));
  }

  async endRace(why = "admin") {
    const c = this.cfg;
    if (c.phase === "results") return;
    c.phase = "results";
    c.endedBy = why; // all = everyone finished, time = the time limit, grace = minutes after the first one home, admin = ended in the admin site
    c.endedAt = Date.now();
    c.pausedBy = null; c.pausedAt = 0; c.pausedName = "";
    c.finished = this.scoreRace(); // best first, with points per category
    await this.ctx.storage.deleteAlarm();
    if (c.link) { c.lastUsed = Date.now(); await this.ctx.storage.setAlarm(c.lastUsed + LINK_DAYS * 864e5); }
    if (c.managed) await this.saveRun();
    await this.savePlays();
  }
  // Play stats: one row per player who started, for the admin site's Plays page.
  async savePlays() {
    const c = this.cfg, roster = c.roster || {}, list = c.finished || [];
    try {
      const raceSecs = Math.max(0, ((c.endedAt || Date.now()) - c.startAt) / 1000);
      const rows = await Promise.all(list.map(async (f) => ({ mode: c.managed ? "admin" : "link", at: c.startAt, dev: roster[f.id]?.dev, secs: f.time != null ? f.time / 1000 : raceSecs,
        progress: f.progress, done: f.place > 0, players: list.length, len: this.raceLength(), name: f.name, who: (await sha256(String(f.id))).slice(0, 12) })));
      if (rows.length) await this.env.ADMIN.get(this.env.ADMIN.idFromName("admin")).addPlays(rows);
    } catch {}
  }
  // Race history (admin races): one row per run, kept in the admin store. Safe to call twice.
  async saveRun() {
    const c = this.cfg;
    try {
      const admin = this.env.ADMIN.get(this.env.ADMIN.idFromName("admin"));
      await admin.saveRun({ code: c.code, raceId: c.raceId, name: c.name, startedAt: c.startAt, endedAt: c.endedAt || Date.now(), length: c.lekki?.length || "full", cutoffMin: parseInt(c.lekki?.cutoffMin) || 0, endedBy: c.endedBy, questions: c.questions?.length || 0, results: c.finished });
      c.savedRun = c.raceId;
    } catch (e) { c.savedRun = 0; }
  }

  players() {
    return this.open().map((ws) => ws.deserializeAttachment()).filter(Boolean);
  }

  socketFor(id, except) {
    return this.open().find((ws) => ws !== except && ws.deserializeAttachment()?.id === id);
  }

  open() {
    // Sockets that are closing still show up in getWebSockets(); skip them.
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === 1);
  }

  hostId() {
    const ps = this.players().sort((a, b) => a.joinedAt - b.joinedAt);
    if (this.cfg?.managed) return ps.find((p) => p.host)?.id ?? null; // only the admin's host key
    return (ps.find((p) => p.host) || ps[0])?.id ?? null;
  }

  roomPayload() {
    const c = this.cfg;
    return {
      t: "room",
      now: Date.now(),
      room: {
        code: c.code, name: c.name, laps: c.laps, isPublic: c.isPublic,
        phase: c.phase, startAt: c.startAt, raceId: c.raceId, raceLaps: c.raceLaps, autoAt: c.autoAt || 0, endAt: c.endAt || 0, cutoff: this.cutoffMs(), endedBy: c.endedBy || null,
        grid: c.grid, results: c.finished, hostId: this.hostId(),
        seed: c.seed, settings: c.settings, questions: c.questions, lekki: c.lekki || null, managed: c.managed, cap: c.managed || c.link ? c.cap : MAX_PLAYERS, dj: c.dj || null, link: !!c.link, noQuiz: !!c.noQuiz, topicName: c.topicName || "",
        pausedBy: c.pausedBy || null, pausedName: c.pausedName || "", pausedAt: c.pausedAt || 0, hardEnd: c.hardEnd || 0,
        players: this.players()
          .sort((a, b) => a.joinedAt - b.joinedAt)
          .map(({ id, name, car, color }) => ({ id, name, car, color })),
      },
    };
  }

  broadcastRoom() {
    this.send(JSON.stringify(this.roomPayload()));
  }

  send(str) {
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(str); } catch {}
    }
  }

  ensureTick() {
    const c = this.cfg;
    const active = (c.phase === "countdown" || c.phase === "racing") && this.open().length > 0;
    if (active && !this.tick) {
      this.tick = setInterval(() => this.onTick(), TICK_MS);
    } else if (!active && this.tick) {
      clearInterval(this.tick);
      this.tick = null;
    }
  }

  onTick() {
    const c = this.cfg;
    const sockets = this.open();
    if (!sockets.length || (c.phase !== "countdown" && c.phase !== "racing")) {
      clearInterval(this.tick);
      this.tick = null;
      return;
    }
    const cars = []; // only the cars that sent something new since the last tick
    for (const id of this.dirty) { const s = this.live.get(id); if (s) cars.push([id, ...s]); }
    this.dirty.clear();
    if (!cars.length) return;
    const msg = JSON.stringify({ t: "snap", now: Date.now(), cars });
    for (const ws of sockets) {
      try { ws.send(msg); } catch {}
    }
  }

  async persist() {
    await this.ctx.storage.put("cfg", this.cfg);
  }

  async updateLobby() {
    const c = this.cfg;
    if (!c) return;
    try {
      const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
      await lobby.upsert({
        code: c.code, name: c.name, laps: c.laps, isPublic: c.isPublic,
        phase: c.phase, players: this.players().length, createdAt: c.createdAt,
      });
    } catch {}
  }
}

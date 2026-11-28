// Lekki Run admin site. Private-link access: the key arrives in the link's #fragment,
// is kept in this browser and sent as a Bearer token. It is removed from the address bar at once.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };
const fmtTime = (ms) => (ms == null ? "—" : `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(1).padStart(4, "0")}`);
const ago = (t) => { if (!t) return "never"; const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
const BLOCKER_NAMES = { bug: "Potholes", lazy: "Broken-down cars", negative: "Flooded roads", roadworks: "Roadworks", traffic: "Traffic jam" };
const EVERY = [["random", "Random spots"], ["0.5", "Every 0.5 km"], ["1", "Every 1 km"], ["2", "Every 2 km"], ["3", "Every 3 km"]];

// ── key from the link ──
const m = location.hash.match(/k=([0-9a-f]{32,64})/i);
if (m) { store.set("wg-admin-key", m[1].toLowerCase()); history.replaceState(null, "", location.pathname); }
let KEY = store.get("wg-admin-key");
let ME = null, OPT = null;

async function api(method, path, body) {
  const r = await fetch("/api/admin/" + path, {
    method, headers: { authorization: "Bearer " + KEY, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let d = {};
  try { d = await r.json(); } catch {}
  if (r.status === 401) { showGate(d.error); throw new Error(d.error); }
  if (!r.ok) throw new Error(d.error || `Something went wrong (${r.status}).`);
  return d;
}
// A release while this page is open: say so, with a Reload button (the page never reloads by itself, so a dialog isn't lost).
const verOf = async () => { const tags = await Promise.all(["admin.js", "admin.css"].map((f) => fetch("/admin/" + f, { method: "HEAD", cache: "no-store" }).then((r) => r.headers.get("etag") || "").catch(() => ""))); return tags.every(Boolean) ? tags.join() : ""; };
let verNow = ""; verOf().then((v) => (verNow = v));
const verCheck = async () => { if (!verNow || document.hidden) return; const v = await verOf(); if (v && v !== verNow) $("newVer").hidden = false; };
setInterval(verCheck, 60000); document.addEventListener("visibilitychange", verCheck);
$("newVerBtn").onclick = () => location.reload();
function toast(msg, ms = 2600) { const t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); }
const fail = (e) => toast(e.message || String(e), 4500);
function showGate(msg) { $("app").hidden = true; $("gate").hidden = false; if (msg) $("gateMsg").textContent = msg + " Ask the owner for a new link."; }

// ── collapsible menu (button, Ctrl/Cmd+\, remembered) ──
function setSide(closed) {
  document.body.classList.toggle("side-closed", closed);
  $("sideBtn").setAttribute("aria-expanded", String(!closed));
  $("sideBtn").title = closed ? "Open menu (Ctrl/⌘ + \\)" : "Collapse menu (Ctrl/⌘ + \\)";
  store.set("wg-admin-side", closed ? "closed" : "open");
}
$("sideBtn").onclick = () => setSide(!document.body.classList.contains("side-closed"));
addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "\\") { e.preventDefault(); $("sideBtn").click(); } });
setSide(store.get("wg-admin-side") === "closed" || (store.get("wg-admin-side") == null && innerWidth < 720));
$("signOut").onclick = () => {
  if (!confirm("Forget the admin link on this browser? You'll need the link again to get back in.")) return;
  store.set("wg-admin-key", null); location.reload();
};

// ── dialog helper ──
function dialog(title, bodyHtml, buttons) {
  $("dlgTitle").textContent = title;
  $("dlgBody").innerHTML = bodyHtml;
  $("dlgFoot").innerHTML = buttons.map((b, i) => `<button class="btn ${b.cls || ""}" type="button" data-i="${i}">${esc(b.label)}</button>`).join("");
  $("dlgFoot").onclick = async (e) => {
    const b = buttons[+e.target.closest("[data-i]")?.dataset.i];
    if (!b) return;
    if (!b.run) return $("dlg").close();
    e.target.disabled = true;
    try { if ((await b.run()) !== false) $("dlg").close(); } catch (err) { fail(err); } finally { e.target.disabled = false; }
  };
  $("dlg").showModal();
  $("dlgBody").querySelector("input,textarea,select")?.focus();
}

// ── routing ──
const TITLES = { plays: "Plays", usage: "Daily usage", races: "Races", billboards: "Billboards", questions: "Question bank", music: "Music", cars: "Cars", history: "Race history", versions: "Versions", admins: "Admins" };
let tab = "races", poll = null, tickAuto = null;
function go() {
  tab = (location.hash.slice(1) || "races").split("/")[0];
  if (!TITLES[tab]) tab = "races";
  for (const a of document.querySelectorAll("[data-tab]")) a.dataset.tab === tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  $("pageTitle").textContent = TITLES[tab];
  document.title = `${TITLES[tab]} · Admin · Lekki Run`;
  clearInterval(poll);
  ({ races: viewRaces, billboards: viewBillboards, questions: viewQuestions, music: viewMusic, cars: viewCars, history: viewHistory, versions: viewVersions, plays: viewPlays, usage: viewUsage, admins: viewAdmins })[tab]().catch(fail);
  if (innerWidth < 720) setSide(true);
}
addEventListener("hashchange", go);

// ═════════════ Daily usage ═════════════
// How many requests the game made today, against the daily limit the owner sets. Cloudflare's free plan allows about
// 100,000 a day for the whole account; staying well under it keeps the other apps on the account running.
async function viewUsage() {
  const u = await api("GET", "usage"); if (tab !== "usage") return;
  const t = u.today, pct = Math.min(100, Math.round((t.n / u.limit) * 100)), n = (v) => Number(v || 0).toLocaleString("en-GB");
  $("main").innerHTML = `
    <section class="card stack" aria-labelledby="useH">
      <h2 id="useH" class="h2">Today (${esc(t.day)}, UTC)</h2>
      <p class="big"><strong>${n(t.n)}</strong> of ${n(u.limit)} requests <span class="muted">(${pct}%)</span></p>
      <div class="meter" role="meter" aria-valuemin="0" aria-valuemax="${u.limit}" aria-valuenow="${t.n}" aria-label="Requests used today"><i style="width:${pct}%" class="${pct >= 100 ? "full" : pct >= 80 ? "warn" : ""}"></i></div>
      <p>${n(t.plays)} solo game${t.plays === 1 ? "" : "s"} opened with music and pictures${t.limited ? ` · ${n(t.limited)} opened after the limit (they could still play, without music and pictures, for one request each)` : ""}.</p>
      <p class="muted small">${t.n >= u.limit ? "The limit is reached: solo games still work but without music and billboard pictures, so each new visit costs one request. Races made in the admin site keep working." : "Once the limit is reached, solo games still work but without music and billboard pictures, so each new visit costs one request. Races made in the admin site always keep working."}
        Your Cloudflare free plan allows about ${n(u.account)} requests a day for the whole account. The count here is close but can be a little under Cloudflare's own figure, and it doesn't include race traffic between players during a race (Cloudflare counts that separately). The limit holds back normal play; it can't stop someone calling the server on purpose. Days start at 1 am Lagos time (midnight UTC).</p>
    </section>
    <form class="card stack" id="limitForm" aria-labelledby="limH">
      <h2 id="limH" class="h2">Daily limit</h2>
      <label class="row">Requests a day <input type="number" id="limit" min="500" max="90000" step="500" value="${u.limit}" style="width:120px"></label>
      <p class="muted small">Between 500 and 90,000. A solo game uses about 5 to 40 requests (more on a player's first visit, while the pictures and songs load).</p>
      <div><button class="btn" type="submit">Save limit</button></div>
    </form>
    <form class="card stack" id="capForm" aria-labelledby="capH">
      <h2 id="capH" class="h2">Players per game link</h2>
      <label class="row">Most players in a link <select id="linkCap">${Array.from({ length: u.linkCapMax - 1 }, (_, k) => k + 2).map((v) => `<option value="${v}"${v === u.linkCap ? " selected" : ""}>${v} players</option>`).join("")}</select></label>
      <p class="muted small">For the links players make themselves on the game page to race friends. Races you make here in the admin site have their own player cap. Links already made keep their size until their maker changes it. More players in a race use more of the daily limit.</p>
      <div><button class="btn" type="submit">Save</button></div>
    </form>
    <section class="card stack" aria-labelledby="daysH">
      <h2 id="daysH" class="h2">Last 14 days</h2>
      ${u.days.length ? `<table class="tbl"><thead><tr><th scope="col">Day (UTC)</th><th scope="col">Requests</th><th scope="col">Solo games</th><th scope="col">After the limit</th></tr></thead>
        <tbody>${u.days.map((d) => `<tr><td>${esc(d.day)}</td><td>${n(d.n)}</td><td>${n(d.plays)}</td><td>${n(d.limited)}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">Nothing counted yet.</p>`}
    </section>`;
  $("limitForm").onsubmit = async (e) => { e.preventDefault(); try { await api("PUT", "usage", { limit: +$("limit").value }); toast("Daily limit saved"); viewUsage(); } catch (err) { fail(err); } };
  $("capForm").onsubmit = async (e) => { e.preventDefault(); try { await api("PUT", "usage", { linkCap: +$("linkCap").value }); toast("Players per link saved"); viewUsage(); } catch (err) { fail(err); } };
}

// ═════════════ Plays ═════════════
// Who played, when, on what, and for how long: one row per player per race (solo, game link or admin race), kept 90 days.
let playDays = 30, playAll = false;
async function viewPlays() {
  const p = await api("GET", `plays?days=${playDays}`); if (tab !== "plays") return;
  const t = p.total || {}, n = (v) => Number(v || 0).toLocaleString("en-GB"), pc = (a, b) => (b ? Math.round((100 * (a || 0)) / b) : 0);
  const dur = (s) => { s = Math.round(s || 0); if (s < 60) return `${s}s`; const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}h ${m}m` : `${m}m ${String(s % 60).padStart(2, "0")}s`; };
  const KIND = { solo: "Solo", link: "Game link", admin: "Admin race" }, DEV = { phone: "📱 Phone", tablet: "📱 Tablet", computer: "💻 Computer" }, LEN = { short: "Short", medium: "Medium", full: "Full", long: "Long" };
  const when = (ms) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const bar = (label, v) => `<div class="pbar"><span>${label}</span><div class="meter" aria-hidden="true"><i style="width:${pc(v, t.plays)}%"></i></div><b>${n(v)} <span class="muted">(${pc(v, t.plays)}%)</span></b></div>`;
  const rows = playAll ? p.recent : p.recent.slice(0, 50);
  $("main").innerHTML = `
    <div class="row" role="group" aria-label="Period">${[7, 30, 90].map((d) => `<button class="btn ${d === playDays ? "" : "ghost"}" data-days="${d}" aria-pressed="${d === playDays}">Last ${d} days</button>`).join("")}</div>
    <section class="card stack" aria-labelledby="plH">
      <h2 id="plH" class="h2">Last ${p.days} days</h2>
      <div class="stats">
        <div><strong>${n(t.plays)}</strong><span>races played</span></div>
        <div><strong>${n(t.people)}</strong><span>people (devices)</span></div>
        <div><strong>${dur(t.plays ? t.secs / t.plays : 0)}</strong><span>average race</span></div>
        <div><strong>${dur(t.secs)}</strong><span>time played in all</span></div>
        <div><strong>${pc(t.done, t.plays)}%</strong><span>got to the end</span></div>
      </div>
      ${t.plays ? `<h3 class="h3">Devices</h3>${bar("Phone", t.phone)}${bar("Tablet", t.tablet)}${bar("Computer", t.computer)}
      <h3 class="h3">Kind of race</h3>${bar("Solo", t.solo)}${bar("Game link", t.link)}${bar("Admin race", t.admin)}` : `<p class="muted">No races yet in this period. Races are counted from 28 November 2026.</p>`}
      <p class="muted small">People are counted by browser: the same person on a phone and a laptop counts twice. Only the name a player types is kept, nothing else about them.</p>
    </section>
    ${p.perDay.length ? `<section class="card stack" aria-labelledby="pdH"><h2 id="pdH" class="h2">By day (UTC)</h2>
      <div class="tblwrap"><table class="tbl"><thead><tr><th scope="col">Day</th><th scope="col">Races</th><th scope="col">People</th><th scope="col">Phone</th><th scope="col">Tablet</th><th scope="col">Computer</th><th scope="col">Time played</th><th scope="col">Got to the end</th></tr></thead>
      <tbody>${p.perDay.map((d) => `<tr><td>${esc(d.day)}</td><td>${n(d.plays)}</td><td>${n(d.people)}</td><td>${n(d.phone)}</td><td>${n(d.tablet)}</td><td>${n(d.computer)}</td><td>${dur(d.secs)}</td><td>${n(d.done)}</td></tr>`).join("")}</tbody></table></div></section>` : ""}
    ${p.recent.length ? `<section class="card stack" aria-labelledby="rcH"><div class="row" style="justify-content:space-between"><h2 id="rcH" class="h2">Each race</h2><div class="row">${ME.owner ? `<button class="btn danger" id="playsDel" disabled>Delete selected</button>` : ""}<button class="btn ghost" id="playsCsv">Download CSV</button></div></div>
      <div class="tblwrap"><table class="tbl"><thead><tr>${ME.owner ? `<th scope="col"><span class="visually-hidden">Select</span></th>` : ""}<th scope="col">When (your time)</th><th scope="col">Player</th><th scope="col">Kind</th><th scope="col">Device</th><th scope="col">Length</th><th scope="col">Time</th><th scope="col">How far</th><th scope="col">Players</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>${ME.owner ? `<td><input type="checkbox" class="pick" value="${r.id}" aria-label="Select the race by ${esc(r.name || "a player")} at ${when(r.at)}"></td>` : ""}<td>${when(r.at)}</td><td>${esc(r.name || "—")}</td><td>${KIND[r.mode] || esc(r.mode)}</td><td>${DEV[r.dev] || esc(r.dev)}</td><td>${LEN[r.len] || esc(r.len || "")}</td><td>${dur(r.secs)}</td><td>${r.done ? "Got to the end" : `${Math.round(r.progress * 100)}%`}</td><td>${n(r.players)}</td></tr>`).join("")}</tbody></table></div>
      ${p.recent.length > 50 ? `<div><button class="btn ghost" id="playsMore">${playAll ? "Show fewer" : `Show all ${n(p.recent.length)}`}</button></div>` : ""}</section>` : ""}`;
  for (const b of document.querySelectorAll("[data-days]")) b.onclick = () => { playDays = +b.dataset.days; viewPlays().catch(fail); };
  const picks = () => [...document.querySelectorAll(".pick:checked")].map((c) => +c.value);
  for (const c of document.querySelectorAll(".pick")) c.onchange = () => { const n = picks().length; $("playsDel").disabled = !n; $("playsDel").textContent = n ? `Delete selected (${n})` : "Delete selected"; };
  if ($("playsDel")) $("playsDel").onclick = () => { const ids = picks(); if (!ids.length) return;
    dialog(`Delete ${ids.length} race row${ids.length === 1 ? "" : "s"}?`, `<p>They are removed from the Plays page and its totals for good. This can't be undone.</p>`,
      [{ label: "Cancel", cls: "ghost" }, { label: "Delete", cls: "danger", run: async () => { const r = await api("DELETE", "plays", { ids }); toast(`Deleted ${r.deleted}`); await viewPlays(); } }]); };
  if ($("playsMore")) $("playsMore").onclick = () => { playAll = !playAll; viewPlays().catch(fail); };
  if ($("playsCsv")) $("playsCsv").onclick = () => {
    const lines = [["When (UTC)", "Player", "Kind", "Device", "Length", "Seconds", "Got to the end", "How far %", "Players"],
      ...p.recent.map((r) => [new Date(r.at).toISOString().slice(0, 16).replace("T", " "), r.name || "", KIND[r.mode] || r.mode, r.dev, r.len || "", r.secs, r.done ? "yes" : "no", Math.round(r.progress * 100), r.players])];
    const blob = new Blob([lines.map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `plays-last-${p.days}-days.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
}

// ═════════════ Races ═════════════
let races = [], status = {};
async function viewRaces() {
  const d = await api("GET", "races?status=1");
  races = d.races; status = d.status || {};
  if (tab !== "races") return; // the admin moved to another section while this loaded
  renderRaces();
  clearInterval(poll); clearInterval(tickAuto);
  tickAuto = setInterval(() => { for (const el of document.querySelectorAll("[data-auto]")) { const s = Math.max(0, Math.round((+el.dataset.auto - Date.now()) / 1000)); el.textContent = `Starts in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; } }, 1000);
  // One request for all races: every 4 s while a race is counting down, running or on a join timer, every 12 s while people
  // wait in a lobby, otherwise every 32 s, so an admin tab left open uses few of the day's requests. Only while visible.
  let tick = 0;
  poll = setInterval(async () => {
    if (document.hidden || $("dlg").open || tab !== "races") return;
    const s = Object.values(status).map((x) => x?.status).filter(Boolean);
    const every = s.some((x) => ["countdown", "racing"].includes(x.phase) || x.autoAt) ? 1 : s.some((x) => x.players?.length) ? 3 : 8;
    if (++tick % every) return;
    try { const d = await api("GET", "races?status=1"); races = d.races; status = d.status || {}; } catch { return; }
    if (tab === "races") renderRaces();
  }, 4000);
}
function phaseLabel(p) { return { lobby: ["Waiting in lobby", "warn"], countdown: ["Countdown", "ok"], racing: ["Racing", "ok"], results: ["Race over", ""] }[p] || [p || "Unknown", ""]; }
function renderRaces() {
  const main = $("main");
  const focus = document.activeElement?.id;
  main.innerHTML = `
    <div class="toolbar"><button class="btn" id="newRace" type="button">+ Create a race</button>
      <span class="muted small">Players join with the race link — no sign-up. Switch a link off to stop new people joining.</span></div>
    <div class="stack">${races.length ? races.map(raceCard).join("") : `<div class="card empty">No races yet. Create one, then share its link.</div>`}</div>`;
  $("newRace").onclick = () => raceDialog();
  main.onclick = onRaceClick;
  main.onchange = onRaceChange;
  if (focus && $(focus)) $(focus).focus();
}
function raceCard(r) {
  const d = status[r.code], st = d?.status;
  const link = `${location.origin}/r/${r.code}`;
  const [pl, pc] = phaseLabel(st?.phase);
  const n = st?.players?.length || 0, mins = r.settings?.joinMinutes || 0;
  const running = st?.phase === "countdown" || st?.phase === "racing";
  const players = st?.players?.length ? st.players.map((p) => `<span class="chip"><i style="background:${esc(p.color)}"></i>${esc(p.name)}${p.host ? " · host" : ""}${running && !p.driving ? " · watching" : ""}</span>`).join("") : `<span class="muted small">Nobody has joined yet.</span>`;
  const CK = ["speed", "team", "values", "know"], cn = (k) => (k === "speed" ? "Speed" : CATL[k] || k);
  const results = st?.results?.length ? `<details><summary>Results</summary><table><thead><tr><th>#</th><th>Driver</th><th>Points</th>${st.results[0].cats ? CK.map((k) => `<th>${esc(cn(k))}</th>`).join("") : ""}<th>Got home</th></tr></thead><tbody>${st.results.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.name)}</td><td><b>${x.score ?? 0}</b></td>${x.cats ? CK.map((k) => `<td>${x.cats[k] ?? 0}</td>`).join("") : ""}<td>${x.place ? `${x.place}${["th", "st", "nd", "rd"][x.place] || "th"} · ${fmtTime(x.time)}` : "still on the road"}</td></tr>`).join("")}</tbody></table></details>` : "";
  return `<article class="card race" data-code="${r.code}">
    <div class="row"><h2>${esc(r.name)}</h2><span class="pill">${r.code}</span><span class="pill ${pc}">${pl}</span><span class="grow"></span>
      <label class="switch"><input type="checkbox" data-act="active" id="act-${r.code}" ${r.active ? "checked" : ""}> Link ${r.active ? "on" : "off"}</label></div>
    <div class="meta muted small"><span>${n}/${r.cap} drivers</span>·<span>${esc(OPT.lengths[r.settings?.length] || "Full route")}</span>·<span>${r.question_count} questions (${r.question_mode === "pick" ? "chosen by you" : "picked at random by the game"})</span>·<span>made by ${esc(r.created_by)}</span></div>
    <div class="linkbox"><input type="text" readonly value="${link}" aria-label="Race link for ${esc(r.name)}"><button class="btn ghost small" data-act="copy" type="button">Copy link</button></div>
    <div class="players">${players}</div>
    ${st?.phase === "results" ? `<p class="small"><b>This race is over.</b> ${{ all: "Every driver got to the finish.", time: "The time limit ran out.", grace: "It ended a few minutes after the first driver got home.", admin: "It was ended from here.", empty: "Everyone left the race, so it ended by itself." }[st.endedBy] || ""} The results are saved in History. Press <b>Back to lobby</b> to get the race ready for the next one, or <b>Start race</b> once drivers are in.</p>` : ""}
    ${qList(r, d)}
    ${results}
    <div class="row">
      ${running ? `<button class="btn small" data-act="end" type="button">End race</button>`
        : st?.autoAt ? `<span class="pill ok" data-auto="${st.autoAt - (st.now || Date.now()) + Date.now()}">Starts in …</span><button class="btn small" data-act="${n ? "start" : "empty"}" type="button">Start now</button><button class="btn ghost small" data-act="cancel" type="button">Cancel timer</button>`
        : mins ? `<button class="btn small" data-act="start" type="button">Start race (${mins} min to join)</button>`
        : n ? `<button class="btn small" data-act="start" type="button">Start race</button>`
        : `<button class="btn small" data-act="empty" type="button" aria-describedby="why-${r.code}">Start race</button><span class="muted small" id="why-${r.code}">Nobody has joined yet: share the link first, or set minutes to join in Edit.</span>`}
      ${st?.phase === "results" ? `<button class="btn ghost small" data-act="lobby" type="button">Back to lobby</button>` : ""}
      <button class="btn ghost small" data-act="host" type="button">Open as host ↗</button>
      <button class="btn ghost small" data-act="music" type="button">Music</button>
      <button class="btn ghost small" data-act="edit" type="button">Edit</button>
      <a class="btn ghost small" href="#history/${r.code}">History</a>
      <span class="grow"></span>
      <button class="btn danger small" data-act="delete" type="button">Delete</button>
    </div>
  </article>`;
}
// The questions a race will ask, in order: as many as its track length has room for.
function qList(r, d) {
  const qs = d?.questions || [], fit = FITS[r.settings?.length] || FITS.full, ask = qs.slice(0, fit);
  if (!qs.length) return `<p class="muted small">This race has no questions left in the bank. Edit it and choose some.</p>`;
  return `<details><summary>Questions it asks: ${ask.length}${qs.length > fit ? ` of the ${qs.length} chosen` : ""}</summary><ol class="small">${ask.map((q) => `<li>${esc(q.q)}</li>`).join("")}</ol>
    ${qs.length > fit ? `<p class="muted small">${esc(OPT.lengths[r.settings?.length] || "Full route")} has room for ${fit} questions, so only the first ${fit} chosen are asked. Untick some, or choose a longer track.</p>` : ""}</details>`;
}
// Music for everyone in a race, while it runs (or in the lobby): pause, resume, next song, a song now, volume.
async function musicDialog(r) {
  const code = r.code, { songs } = await api("GET", "songs");
  let dj = status[code]?.status?.dj || null;
  const raceVol = r.settings?.music ?? 100;
  const line = () => `<b>${dj?.paused ? "Paused for everyone" : "Playing"}</b> · volume ${dj?.vol ?? raceVol}%${dj?.vol === null || dj?.vol === undefined ? " (the race setting)" : ""}${dj?.act === "play" && dj.name ? ` · last picked: ${esc(dj.name)}` : ""}`;
  const send = async (body, msg) => { const d = await api("POST", `races/${code}/music`, body); dj = d.dj; if (status[code]?.status) status[code].status.dj = dj; $("djState").innerHTML = line(); $("djPause").textContent = dj.paused ? "Resume for everyone" : "Pause for everyone"; $("djVol").value = dj.vol ?? raceVol; $("djVolN").textContent = (dj.vol ?? raceVol) + "%"; toast(msg); };
  dialog(`Music · ${r.name}`, `
    <p class="small" id="djState" role="status" aria-live="polite">${line()}</p>
    <p class="muted small">Reaches everyone in the race straight away. Players can still turn their own music down or off. Going back to the lobby puts the volume and pause back to the race setting.</p>
    <div class="row"><button class="btn small" type="button" id="djPause">${dj?.paused ? "Resume for everyone" : "Pause for everyone"}</button>
      <button class="btn ghost small" type="button" id="djNext">Next song</button>
      <button class="btn ghost small" type="button" id="djReset">Back to the race setting</button></div>
    <label class="f">Volume for everyone <output id="djVolN">${dj?.vol ?? raceVol}%</output><input type="range" id="djVol" min="0" max="100" step="5" value="${dj?.vol ?? raceVol}"></label>
    <h3 class="h2">Play a song now</h3>
    <ul class="songs">${songs.length ? songs.map((x) => `<li class="card song"><strong class="grow">${esc(x.name)}</strong><button class="btn ghost small" type="button" data-play="${x.id}" aria-label="Play ${esc(x.name)} now for everyone">Play now</button></li>`).join("") : `<li class="card empty">No songs yet. Upload some on the Music page.</li>`}</ul>`,
    [{ label: "Close", cls: "ghost" }]);
  const guard = (fn) => async (e) => { const b = e.currentTarget || e.target; b.disabled = true; try { await fn(e); } catch (err) { fail(err); } finally { b.disabled = false; } };
  $("djPause").onclick = guard(() => send({ act: dj?.paused ? "resume" : "pause" }, dj?.paused ? "Music back on for everyone" : "Music paused for everyone"));
  $("djNext").onclick = guard(() => send({ act: "next" }, "Next song for everyone"));
  $("djReset").onclick = guard(() => send({ act: "reset" }, "Music back to the race setting"));
  $("djVol").oninput = () => ($("djVolN").textContent = $("djVol").value + "%");
  $("djVol").onchange = guard(() => send({ act: "vol", vol: +$("djVol").value }, `Volume ${$("djVol").value}% for everyone`));
  for (const b of $("dlgBody").querySelectorAll("[data-play]")) b.onclick = guard(() => send({ act: "play", songId: b.dataset.play }, "Playing it now for everyone"));
}
async function onRaceClick(e) {
  const b = e.target.closest("button[data-act]"); if (!b) return;
  const code = b.closest("[data-code]").dataset.code, r = races.find((x) => x.code === code), act = b.dataset.act;
  try {
    if (act === "copy") { await navigator.clipboard.writeText(`${location.origin}/r/${code}`); toast("Link copied"); return; }
    if (act === "host") {
      // Same site as the game: hand it the host key so this browser is the host there.
      localStorage.setItem("wg-host-" + code, JSON.stringify(status[code]?.hostKey || "")); // the game reads JSON
      open(`/r/${code}`, "_blank", "noopener"); return;
    }
    if (act === "edit") return raceDialog(r);
    if (act === "music") return musicDialog(r);
    if (act === "empty") { toast("Nobody has joined yet, so there's no one to race. Share the race link: Start race works once someone is in. Or use Edit to set minutes to join, so the race waits for people and starts by itself.", 7000); return; }
    if (act === "delete") {
      dialog("Delete this race?", `<p>“${esc(r.name)}” (${code}) will be deleted for good. Its link stops working and anyone in it is sent out. This can't be undone.</p>`,
        [{ label: "Cancel", cls: "ghost" }, { label: "Delete race", cls: "danger", run: async () => { await api("DELETE", "races/" + code); toast("Race deleted"); await viewRaces(); } }]);
      return;
    }
    b.disabled = true;
    const res = await api("POST", `races/${code}/${act}`);
    toast(act === "start" && res.autoAt ? `Join timer started: the race starts in ${r.settings?.joinMinutes} min` : { start: "Race starting", end: "Race ended", lobby: "Back to the lobby", cancel: "Join timer stopped" }[act]);
    status[code] = await api("GET", "races/" + code); renderRaces();
  } catch (err) { fail(err); b.disabled = false; }
}
async function onRaceChange(e) {
  if (e.target.dataset.act !== "active") return;
  const code = e.target.closest("[data-code]").dataset.code, on = e.target.checked;
  try {
    const d = await api("PATCH", "races/" + code, { active: on });
    races = races.map((r) => (r.code === code ? d.race : r));
    toast(on ? "Link is on: people can join" : "Link is off: nobody new can join");
    renderRaces();
  } catch (err) { fail(err); e.target.checked = !on; }
}

let bank = null;
async function loadBank() { bank = (await api("GET", "questions")).questions; return bank; }
const TRAFFIC_NORMAL = { short: 260, medium: 403, full: 527, long: 819 }, TRAFFIC_MAX = { short: 338, medium: 524, full: 686, long: 1000 }; // cars on the road at any moment: "Normal", and the most each length holds without vehicles overlapping (measured from the game)
const FITS = { short: 2, medium: 4, full: 7, long: 12 }; // questions each track length has room for (one per split place)
async function raceDialog(r) {
  await loadBank();
  const s = r?.settings || {}, bl = s.blockers || {};
  const mode = r?.question_mode || "random";
  const picked = new Set(mode === "pick" ? r?.question_ids || [] : []); // a random race's pick is not ticked: you choose from scratch
  const blRows = OPT.blockers.map((k) => `<tr><td>${BLOCKER_NAMES[k] || k}</td>
    <td><input type="number" min="0" max="20" name="bl-${k}-count" value="${bl[k]?.count ?? 0}" aria-label="${BLOCKER_NAMES[k]} count"></td>
    <td><select name="bl-${k}-every" aria-label="${BLOCKER_NAMES[k]} spacing">${EVERY.map(([v, l]) => `<option value="${v}" ${String(bl[k]?.every ?? "random") === v ? "selected" : ""}>${l}</option>`).join("")}</select></td></tr>`).join("");
  const body = `
    <div class="grid2">
      <label class="f">Race name<input type="text" name="name" maxlength="40" value="${esc(r?.name || "Group race")}" required></label>
      <label class="f">Most drivers (${OPT.capMin}–${OPT.capMax})<input type="number" name="cap" min="${OPT.capMin}" max="${OPT.capMax}" value="${r?.cap ?? OPT.capDefault}">
        <span class="muted small">10 keeps the road from getting crowded. People who come later can watch.</span></label>
    </div>
    <fieldset><legend>Questions</legend>
      ${bank.length ? "" : `<p class="muted">The question bank is empty. Add questions in Question bank first, or load the starter questions there.</p>`}
      <div class="row"><label class="row"><input type="radio" name="qmode" value="random" ${mode === "random" ? "checked" : ""}> Pick for me at random</label>
        <label class="row"><input type="radio" name="qmode" value="pick" ${mode === "pick" ? "checked" : ""}> Let me choose</label></div>
      <label class="f" id="qcountWrap">How many questions (bank has ${bank.length})<input type="number" name="qcount" min="1" max="${Math.max(1, Math.min(80, bank.length))}" value="${Math.min(r?.question_count || 15, Math.max(1, bank.length))}"></label>
      <div id="qpickWrap"><input type="search" id="qsearch" placeholder="Search questions" aria-label="Search questions">
        <p class="muted small"><span id="qpicked">${picked.size}</span> chosen</p>
        <div class="pick" id="qpick">${bank.map((q) => `<label data-text="${esc((q.q + " " + q.answers.join(" ") + " " + (q.category || "")).toLowerCase())}"><input type="checkbox" value="${q.id}" ${picked.has(q.id) ? "checked" : ""}><span>${esc(q.q)} <span class="muted small">(${q.answers.length} answers)</span></span></label>`).join("")}</div></div>
      ${r ? `<p class="muted small">Saving picks the questions again (random) or uses your choice. Only possible when the race isn't running.</p>` : ""}
      <p class="muted small">At each question the road splits into separate roads, one per answer: keep left, straight on, or keep right (on Third Mainland Bridge only straight on or keep right). The roads join again about 300 m later; a wrong road winds and takes about 4 to 5 seconds longer, and a wrong straight road is jammed. The question shows on screen about 250 m before the split, with one big banner over the road at the split itself; the answer shows as soon as the roads part. Right road: +100 points in the question's category and a boost; wrong road: −30. A question has room for 3 answers on land and 2 on the bridge, so extra wrong answers are left out. Splits are spaced out at fixed places, so a race asks at most 2 questions on Short, 4 on Medium, 7 on the Full route and 12 on Long.</p>
    </fieldset>
    <fieldset><legend>Lekki Run setup</legend>
      <div class="grid2">
        <label class="f">Track length<select name="length">${Object.entries(OPT.lengths).map(([k, l]) => `<option value="${k}" ${s.length === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label class="f">Minutes to join after you press Start race (0 = start at once)<input type="number" name="joinMinutes" min="0" max="60" value="${s.joinMinutes ?? 0}"></label>
        <label class="f">Time limit in minutes (0 = none)<input type="number" name="cutoffMin" min="0" max="60" value="${s.cutoffMin ?? 0}">
          <span class="muted small">When the time is up the race ends for everyone, and drivers still on the road are scored where they are.</span></label>
        <p class="muted small" id="fitNote"></p>
      </div>
      <div class="grid2">
        <label class="f">Game sounds (engine, horns, beeps) <output id="sfxN">${s.sfx ?? 100}%</output><input type="range" name="sfx" min="0" max="100" step="5" value="${s.sfx ?? 100}"></label>
        <label class="f">Music <output id="musN">${s.music ?? 100}%</output><input type="range" name="music" min="0" max="100" step="5" value="${s.music ?? 100}"></label>
      </div>
      <div class="grid2">
        <label class="f">Other cars on the road<select name="traffic">${[["off", "Off: only the racers"], ["low", "Low"], ["normal", "Normal (the usual)"], ["high", "High"], ["exact", "Choose a number"]].map(([k, l]) => `<option value="${k}" ${(s.traffic || "normal") === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label class="f" id="carsWrap">How many cars (0–1000)<input type="number" name="trafficCars" min="0" max="1000" value="${s.trafficCars || 50}"></label>
      </div>
      <p class="muted small" id="trafficNote"></p>
      <p class="muted small">Set game sounds to 0% for music only. Players can still turn their own sound down, but not above what you set here.</p>
      <label class="row"><input type="checkbox" name="pickups" ${s.pickups === false ? "" : "checked"}> Friends waiting for a lift (pick one up for points and a 5-second boost)</label>
      <label class="f">Friends to pick up: one name per line (up to 12). The number of names is the number of pick-up stops.<textarea name="colleagues" rows="5">${esc((s.colleagues || ["Ada", "Tunde", "Ngozi", "Emeka", "Bisi", "Chidi", "Funke", "Yemi"]).join("\n"))}</textarea></label>
      <table class="blockers"><thead><tr><th>Blocker</th><th>How many</th><th>Where</th></tr></thead><tbody>${blRows}</tbody></table>
    </fieldset>`;
  dialog(r ? `Edit “${r.name}”` : "Create a race", body, [
    { label: "Cancel", cls: "ghost" },
    { label: r ? "Save changes" : "Create race", run: async () => {
      const f = $("dlgForm"), v = (n) => f.elements.namedItem(n)?.value;
      const qmode = f.querySelector("[name=qmode]:checked").value;
      const ids = [...$("qpick").querySelectorAll("input:checked")].map((i) => i.value);
      if (qmode === "pick" && !ids.length) { toast("Choose at least one question, or switch to “Pick for me”."); return false; }
      if (!bank.length) { toast("Add some questions to the bank first."); return false; }
      const blockers = Object.fromEntries(OPT.blockers.map((k) => [k, { count: +v(`bl-${k}-count`) || 0, every: v(`bl-${k}-every`) }]));
      const payload = { name: v("name"), cap: +v("cap"), questionMode: qmode, questionCount: +v("qcount"), questionIds: ids,
        settings: { length: v("length"), joinMinutes: +v("joinMinutes") || 0, cutoffMin: +v("cutoffMin") || 0, traffic: v("traffic"), trafficCars: +v("trafficCars") || 0, sfx: +v("sfx"), music: +v("music"), pickups: f.elements.pickups.checked, colleagues: v("colleagues").split("\n").map((n) => n.trim()).filter(Boolean), blockers } };
      if (r) await api("PATCH", "races/" + r.code, payload); else await api("POST", "races", payload);
      toast(r ? "Race saved" : "Race created — copy its link to share");
      await viewRaces();
    } },
  ]);
  const sync = () => {
    const pick = $("dlgForm").querySelector("[name=qmode]:checked").value === "pick";
    $("qpickWrap").hidden = !pick; $("qcountWrap").hidden = pick;
  };
  for (const el of $("dlgForm").querySelectorAll("[name=qmode]")) el.onchange = sync;
  sync();
  const F = { length: $("dlgForm").querySelector("[name=length]"), traffic: $("dlgForm").querySelector("[name=traffic]"), sfx: $("dlgForm").querySelector("[name=sfx]"), music: $("dlgForm").querySelector("[name=music]") }, fit = () => { const n = FITS[F.length.value], pick = $("dlgForm").querySelector("[name=qmode]:checked")?.value === "pick", k = $("qpick").querySelectorAll("input:checked").length;
    $("fitNote").textContent = !n ? "" : pick && k > n ? `${OPT.lengths[F.length.value]} has room for ${n} questions. You have chosen ${k}, so only the first ${n} ticked (top to bottom) are asked.` : `${OPT.lengths[F.length.value]} has room for ${n} questions.`; };
  const tr = () => { const n = TRAFFIC_NORMAL[F.length.value] || TRAFFIC_NORMAL.full, mx = TRAFFIC_MAX[F.length.value] || TRAFFIC_MAX.full, m = F.traffic.value; $("carsWrap").hidden = m !== "exact";
    $("trafficNote").textContent = `On this length the usual amount is about ${n} cars (danfos, taxis, cars, buses and trucks, mixed at random); the most it holds is ${mx}. ` + ({ off: "Off: only the racers are on the road, and traffic jams are switched off too.", low: `Low is about ${Math.round(n * 0.35)}.`, normal: "", high: `High is about ${Math.min(mx, Math.round(n * 1.3))}.`, exact: `A number above ${mx} gives ${mx}.` }[m] || ""); };
  F.length.onchange = () => { fit(); tr(); }; F.traffic.onchange = tr; fit(); tr();
  F.sfx.oninput = () => ($("sfxN").textContent = F.sfx.value + "%"); F.music.oninput = () => ($("musN").textContent = F.music.value + "%");
  $("qpick").onchange = () => { $("qpicked").textContent = $("qpick").querySelectorAll("input:checked").length; fit(); };
  for (const el of $("dlgForm").querySelectorAll("[name=qmode]")) el.addEventListener("change", fit);
  $("qsearch").oninput = (e) => { const t = e.target.value.toLowerCase(); for (const l of $("qpick").children) l.hidden = t && !l.dataset.text.includes(t); };
}

// ═════════════ Race history ═════════════
const LEN_NAME = (k) => OPT.lengths[k] || k;
async function viewHistory() {
  const code = (location.hash.split("/")[1] || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const [d] = await Promise.all([api("GET", "runs" + (code ? "?code=" + code : "")), loadCats().catch(() => {})]);
  if (tab !== "history") return;
  const main = $("main");
  main.innerHTML = `<p class="muted">Every finished race, newest first. Running the same race again adds a new entry. Click one to see the leaderboard and each driver's points.</p>
    ${code ? `<p><span class="pill">${esc(code)}</span> only · <a href="#history">Show all races</a></p>` : ""}
    <div class="card"><table class="hist"><thead><tr><th>When</th><th>Race</th><th>Length</th><th>Drivers</th><th>Winner</th><th>Ended</th><th></th></tr></thead><tbody>
    ${d.runs.length ? d.runs.map((r) => `<tr><td>${new Date(r.ended_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</td><td>${esc(r.race_name)} <span class="muted small">${esc(r.code)}</span></td><td>${esc(LEN_NAME(r.length))}</td><td>${r.players}</td><td>${esc(r.winner || "—")}</td>
      <td>${{ time: r.cutoff_min ? `Time limit (${r.cutoff_min} min)` : "Out of time", grace: "Time to finish ran out", all: "Everyone finished", admin: "Ended by an admin", empty: "Everyone left" }[r.ended_by] || esc(r.ended_by || "—")}</td>
      <td><button class="btn ghost small" data-run="${r.id}" type="button">Details</button></td></tr>`).join("") : `<tr><td colspan="7" class="muted">No finished races yet. They appear here when a race ends.</td></tr>`}
    </tbody></table></div>`;
  main.onclick = (e) => { const b = e.target.closest("[data-run]"); if (b) runDialog(b.dataset.run); };
  main.onchange = null;
}
async function runDialog(id) {
  const { run } = await api("GET", "runs/" + id), CK = ["speed", "team", "values", "know"], cn = (k) => (k === "speed" ? "Speed" : CATL[k] || k);
  const ord = (n) => n + (["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || "th");
  const evLine = (x) => { const e = x.detail?.ev; if (!e) return ""; const q = ["know", "team", "values"].map((c) => `${esc(CATL[c] || c)}: ${e.q?.[c]?.[0] ?? 0} right, ${e.q?.[c]?.[1] ?? 0} wrong`).join(" · ");
    const h = Object.entries(e.haz || {}).filter(([, n]) => n).map(([k, n]) => `${n} ${esc(BLOCKER_NAMES[k] || k).toLowerCase()}`).join(", ");
    return `${q} · ${e.picks ?? 0} friend${e.picks === 1 ? "" : "s"} picked up · ${h ? "hit " + h : "no slow-downs hit"}`; };
  const rows = run.results.map((x) => `<tr><td>${x.rank}</td><td><i class="dot" style="background:${esc(x.color)}"></i> ${esc(x.name)}</td><td><b>${x.total}</b></td><td>${x.speed}</td><td>${x.team}</td><td>${x.vals}</td><td>${x.know}</td>
    <td>${x.place ? `${ord(x.place)} · ${fmtTime(x.time_ms)}` : `${Math.round(x.progress * 100)}% of the way`}</td></tr><tr class="sub"><td></td><td colspan="7" class="muted small">${evLine(x)}</td></tr>`).join("");
  const csv = () => { const head = ["Rank", "Driver", "Points", ...CK.map(cn), "Got home", "Time", "Progress %"];
    const lines = [head, ...run.results.map((x) => [x.rank, x.name, x.total, x.speed, x.team, x.vals, x.know, x.place || "", x.time_ms == null ? "" : fmtTime(x.time_ms), Math.round(x.progress * 100)])];
    const blob = new Blob([lines.map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${run.race_name.replace(/[^\w-]+/g, "-")}-${new Date(run.ended_at).toISOString().slice(0, 10)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); return false; };
  dialog(`${run.race_name} · ${new Date(run.ended_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`,
    `<p class="muted small">${esc(LEN_NAME(run.length))} · ${run.questions} questions · ${run.players} drivers${run.cutoff_min ? ` · ${run.cutoff_min}-minute time limit` : ""}. Points: speed (getting home, being in front at each part of the route), ${esc(cn("team"))} (friends picked up, teamwork questions), ${esc(cn("values"))} (values questions, keeping clear of slow-downs), ${esc(cn("know"))} (knowledge questions).</p>
    <div class="scroll"><table class="hist"><thead><tr><th>#</th><th>Driver</th><th>Points</th>${CK.map((k) => `<th>${esc(cn(k))}</th>`).join("")}<th>Got home</th></tr></thead><tbody>${rows}</tbody></table></div>`,
    [...(ME.owner ? [{ label: "Delete this entry", cls: "danger", run: async () => { if (!confirm("Delete this race's history entry for good?")) return false; await api("DELETE", "runs/" + id); toast("Deleted"); await viewHistory(); } }] : []),
      { label: "Download CSV", cls: "ghost", run: csv }, { label: "Close" }]);
}

// ═════════════ Billboards ═════════════
// Spot positions come from the same code the games use, so the map always matches the road.
const TRACK_INFO = {
  lekki: { label: "Lekki Run", w: 1024, h: 380, shape: "about 8 : 3 — e.g. 1600 × 600" },
};
const spotCache = {};
async function trackSpots(track) {
  if (spotCache[track]) return spotCache[track];
  const { createRoad, lekkiSpots } = await import("/lofi/sim.js");
  const R = createRoad(await (await fetch("/lofi/route-long.json")).json()); // the long road: it has every board (the Ikeja stretch's too)
  const road = []; for (let i = 0; i < R.N; i += 10) road.push([R.x[i], R.z[i]]);
  // the big banner over the finish line comes first in the list
  spotCache[track] = Object.assign([{ id: "lfinish", name: "Finish line banner (over the line at the finish)", x: R.x[R.finish], z: R.z[R.finish] }, ...lekkiSpots(R).sort((p, q) => p.i - q.i)], { road }); // listed along the road from Ikeja; the order inside lekkiSpots stays (it picks each board's built-in ad)
  return spotCache[track];
}
// Same drawing as the games: "whole" fits all of it on the background colour, "fill" crops to the board.
function drawBoard(cv, im, fit, bg) {
  const g = cv.getContext("2d"), w = cv.width, h = cv.height;
  g.fillStyle = bg || "#ffffff"; g.fillRect(0, 0, w, h);
  if (!im?.width) return;
  const k = fit === "whole" ? Math.min(w / im.width, h / im.height) : Math.max(w / im.width, h / im.height);
  g.drawImage(im, (w - im.width * k) / 2, (h - im.height * k) / 2, im.width * k, im.height * k);
}
const loadImg = (src) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("Couldn't read that picture.")); im.src = src; });

let bbTrack = "lekki", bbSel = null;
async function viewBillboards() {
  const main = $("main");
  main.innerHTML = `<p class="muted">Loading…</p>`;
  const [{ images }, { placements }, spots, tpl] = await Promise.all([api("GET", "images"), api("GET", "placements"), trackSpots(bbTrack), api("GET", "templates")]);
  if (tab !== "billboards") return;
  // Pictures that ship with the game (topic packs) can sit on boards too: list them as choices next to the uploads.
  const packRefs = new Map();
  for (const t of tpl.templates) for (const ref of Object.values(t.data?.[bbTrack] || {})) if (String(ref).startsWith("/packs/") && !packRefs.has(ref)) packRefs.set(ref, `${t.name} · picture ${packRefs.size + 1}`);
  for (const ref of Object.values(placements[bbTrack] || {})) if (String(ref).startsWith("/packs/") && !packRefs.has(ref)) packRefs.set(ref, `Built-in picture ${packRefs.size + 1}`);
  const opts = (cur) => images.map((x) => `<option value="${x.id}" ${cur === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("") + [...packRefs].map(([ref, name]) => `<option value="${esc(ref)}" ${cur === ref ? "selected" : ""}>${esc(name)}</option>`).join("");
  const pl = { ...(placements[bbTrack] || {}) };
  const byId = new Map(images.map((x) => [x.id, x]));
  const info = TRACK_INFO[bbTrack];
  main.innerHTML = `
    <section class="stack" aria-labelledby="tplH">
      <div class="toolbar"><h2 id="tplH" class="h2">Templates</h2>
        <button class="btn" id="tplSave" type="button">+ Save the boards as a template</button>
        <span class="muted small">A template keeps every board's picture under one name (for example Icebreaker or Conference). Put one up with one click instead of placing pictures again.${tpl.templates.some((t) => t.topic) ? " Templates marked Topic also have questions: solo players and group links can pick them as trivia." : ""}</span></div>
      <div class="tpls" id="tpls">${tpl.templates.length ? tpl.templates.map((t) => `<div class="card tpl" data-id="${t.id}">
          <div><strong>${esc(t.name)}</strong> ${t.id === tpl.active ? `<span class="badge ok">On the boards now</span>` : ""} ${t.topic ? `<span class="badge">Topic · ${t.questions.length} questions</span>` : ""}
            <div class="muted small">${t.boards} board${t.boards === 1 ? "" : "s"} with pictures · saved ${ago(t.updated_at)}</div></div>
          <div class="row"><button class="btn small" data-act="apply" type="button">Put up</button><button class="btn ghost small" data-act="update" type="button">Replace with the boards now</button>
            <button class="btn ghost small" data-act="edit" type="button">Name, topic and questions</button><button class="btn danger small" data-act="del" type="button">Delete</button></div>
        </div>`).join("") : `<div class="card empty">No templates yet. Place pictures below, save the placements, then save them as a template.</div>`}</div>
    </section>
    <section class="stack" aria-labelledby="libH">
      <div class="toolbar"><h2 id="libH" class="h2">Pictures</h2>
        <label class="btn" for="upl">+ Upload pictures</label><input type="file" id="upl" accept="image/png,image/jpeg,image/webp" multiple class="visually-hidden">
        <span class="muted small">PNG, JPEG or WebP. Board shape: ${TRACK_INFO.lekki.shape}. Use only pictures you have the right to show.</span></div>
      <div id="uplStatus" class="muted small" role="status" aria-live="polite"></div>
      <div class="lib" id="lib">${images.length ? images.map((x) => `<figure class="card pic" data-id="${x.id}">
          <img src="/api/media/${x.id}" alt="${esc(x.name)}" width="${x.w || 320}" height="${x.h || 160}" loading="lazy">
          <figcaption><strong>${esc(x.name)}</strong><span class="muted small">${x.w}×${x.h} · ${Math.round(x.size / 1024)} KB · ${x.fit === "whole" ? "fit whole picture" : "fill board"} · on ${x.uses} board${x.uses === 1 ? "" : "s"}</span></figcaption>
          <div class="row"><button class="btn ghost small" data-act="edit" type="button">Edit</button><button class="btn danger small" data-act="del" type="button">Delete</button></div>
        </figure>`).join("") : `<div class="card empty">No pictures yet. Upload one to put it on a billboard.</div>`}</div>
    </section>
    <section class="stack" aria-labelledby="plH">
      <div class="toolbar"><h2 id="plH" class="h2">Where they go</h2>
        <span class="muted small">Boards along the Lekki Run. Every race shows the pictures you save here; boards left empty show the built-in text boards.</span></div>
      <div class="placer">
        <div class="card mapcard"><div class="row"><span class="grow"></span><button class="btn ghost small" id="bigMap" type="button" aria-pressed="false" title="Full-screen map (Esc to return)">⛶ Expand map</button></div><svg id="map" role="img" aria-label="Map of the ${esc(info.label)} with ${spots.length} billboards"></svg>
          <p class="muted small">Click a numbered board on the map, or use the list.</p></div>
        <div class="card stack">
          <div class="spotlist" id="spots">${spots.map((sp, n) => `<label class="spot" data-spot="${sp.id}"><span><b>${n + 1}.</b> ${esc(sp.name)}</span>
            <select data-spot="${sp.id}" aria-label="Board ${n + 1}: ${esc(sp.name)}"><option value="">Text board</option>${opts(pl[sp.id])}</select></label>`).join("")}</div>
          <div class="row"><button class="btn" id="savePl" type="button">Save placements</button>
            <button class="btn ghost small" id="clearAll" type="button">Clear all</button></div>
          ${images.length ? `<div class="row small"><label class="row">Quick fill: <select id="fillImg" aria-label="Picture for quick fill" style="width:auto;max-width:200px">${images.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select></label>
            <button class="btn ghost small" id="fillAll" type="button">on every board</button><button class="btn ghost small" id="fillAlt" type="button">on every other board</button></div>
          <p class="muted small">Quick fill and Clear all change the list; nothing is saved until you press Save placements.</p>` : ""}
          <div><p class="muted small">Preview of board <span id="pvN">—</span></p><canvas id="pv" width="${info.w / 2}" height="${info.h / 2}" class="preview" aria-label="Preview of the selected board"></canvas></div>
        </div>
      </div>
    </section>`;

  // map
  const svg = $("map"), xs = spots.road.map((p) => p[0]).concat(spots.map((s) => s.x)), zs = spots.road.map((p) => p[1]).concat(spots.map((s) => s.z));
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const r = Math.max(maxX - minX, maxZ - minZ) / 40, pad = r * 1.6;
  const W = maxX - minX + 2 * pad, H = maxZ - minZ + 2 * pad;
  svg.setAttribute("viewBox", `${minX - pad} ${minZ - pad} ${W} ${H}`);
  const used = () => Object.fromEntries([...$("spots").querySelectorAll("select")].map((s) => [s.dataset.spot, s.value]));
  const drawMap = () => {
    const u = used();
    svg.innerHTML = `<polyline points="${spots.road.map((p) => p.join(",")).join(" ")}" fill="none" stroke="var(--muted)" stroke-width="${r * 0.9}" stroke-linejoin="round" stroke-linecap="round" opacity=".55"/>
      <circle cx="${spots.road[0][0]}" cy="${spots.road[0][1]}" r="${r * 1.1}" fill="var(--ok)"><title>Start</title></circle>
      ${spots.map((sp, n) => `<g class="dot${u[sp.id] ? " has" : ""}${bbSel === sp.id ? " sel" : ""}" data-spot="${sp.id}"><circle cx="${sp.x}" cy="${sp.z}" r="${r}"/><text x="${sp.x}" y="${sp.z}" font-size="${r * 1.1}" dy=".35em" text-anchor="middle">${n + 1}</text><title>${n + 1}. ${esc(sp.name)}</title></g>`).join("")}`;
  };
  const preview = async () => {
    const sp = spots.find((s) => s.id === bbSel), n = spots.indexOf(sp);
    $("pvN").textContent = sp ? `${n + 1} (${sp.name})` : "— pick one";
    const cv = $("pv"), id = sp ? $("spots").querySelector(`select[data-spot="${sp.id}"]`).value : "";
    const x = byId.get(id) || (String(id).startsWith("/packs/") ? { url: id, fit: "fill", bg: "#ffffff" } : null);
    if (!x) { const g = cv.getContext("2d"); g.fillStyle = "#334155"; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = "#fff"; g.font = "600 20px system-ui"; g.textAlign = "center"; g.fillText(sp ? "Text board (built-in ad)" : "Pick a board", cv.width / 2, cv.height / 2); return; }
    try { drawBoard(cv, await loadImg(x.url || "/api/media/" + x.id), x.fit, x.bg); } catch {}
  };
  const select = (id, focus) => {
    bbSel = id; drawMap(); preview();
    for (const l of $("spots").children) l.classList.toggle("sel", l.dataset.spot === id);
    const el = $("spots").querySelector(`label[data-spot="${id}"]`);
    if (el && focus) { el.scrollIntoView({ block: "nearest" }); el.querySelector("select").focus(); }
  };
  drawMap(); preview();
  svg.onclick = (e) => { const g = e.target.closest("[data-spot]"); if (g) select(g.dataset.spot, true); };
  $("spots").onfocusin = (e) => { const s = e.target.closest("select[data-spot]"); if (s && bbSel !== s.dataset.spot) select(s.dataset.spot); };
  $("spots").onchange = () => { drawMap(); preview(); };
  const setAll = (id, every = 1) => { [...$("spots").querySelectorAll("select")].forEach((s, n) => { if (n % every === 0) s.value = id; }); drawMap(); preview(); };
  if ($("fillAll")) { $("fillAll").onclick = () => setAll($("fillImg").value); $("fillAlt").onclick = () => setAll($("fillImg").value, 2); }
  $("clearAll").onclick = () => setAll("");
  // Full-screen placing: map and list fill the window; Esc or the same button returns.
  const big = (on) => { $("main").querySelector(".placer").classList.toggle("big", on); $("bigMap").setAttribute("aria-pressed", String(on)); $("bigMap").textContent = on ? "✕ Exit full screen" : "⛶ Expand map"; };
  $("bigMap").onclick = () => big(!$("main").querySelector(".placer").classList.contains("big"));
  onkeydown = (e) => { if (e.key === "Escape" && $("main").querySelector(".placer.big") && !$("dlg").open) big(false); };
  $("savePl").onclick = async () => {
    const out = Object.fromEntries(Object.entries(used()).filter(([, v]) => v));
    try { await api("PUT", "placements/" + bbTrack, { placements: out }); toast(`Saved: ${Object.keys(out).length} board${Object.keys(out).length === 1 ? "" : "s"} with pictures`); viewBillboards(); } catch (e) { fail(e); }
  };
  $("upl").onchange = (e) => uploadFiles([...e.target.files]);
  // templates
  const tplOf = (id) => tpl.templates.find((t) => t.id === id);
  $("tplSave").onclick = () => dialog("Save the boards as a template", `<p class="muted small">Saves the pictures on the boards now (as last saved with Save placements).</p><label class="f">Template name<input type="text" id="tName" maxlength="60" placeholder="For example: Conference"></label>`,
    [{ label: "Cancel", cls: "ghost" }, { label: "Save template", run: async () => { const name = $("tName").value.trim(); if (!name) { toast("Give the template a name."); return false; } await api("POST", "templates", { name, fromCurrent: true }); toast("Template saved"); viewBillboards(); } }]);
  $("tpls").onclick = async (e) => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const t = tplOf(b.closest("[data-id]").dataset.id); if (!t) return;
    if (b.dataset.act === "apply") return dialog(`Put up “${t.name}”?`, `<p>Every board switches to this template's pictures for everyone, from the next race. The pictures on the boards now are replaced${tpl.templates.some((x) => x.id === tpl.active) ? "" : " (save them as a template first if you want to keep them)"}.</p>`,
      [{ label: "Cancel", cls: "ghost" }, { label: "Put it up", run: async () => { await api("POST", `templates/${t.id}/apply`); toast(`“${t.name}” is on the boards`); viewBillboards(); } }]);
    if (b.dataset.act === "update") return dialog(`Replace “${t.name}”?`, `<p>The template gets the pictures on the boards now. Its name, topic and questions stay.</p>`,
      [{ label: "Cancel", cls: "ghost" }, { label: "Replace", run: async () => { await api("PATCH", "templates/" + t.id, { name: t.name, fromCurrent: true }); toast("Template updated"); viewBillboards(); } }]);
    if (b.dataset.act === "del") return dialog(`Delete “${t.name}”?`, `<p>The template goes; the pictures stay in your library and on the boards.</p>`,
      [{ label: "Cancel", cls: "ghost" }, { label: "Delete", cls: "danger", run: async () => { await api("DELETE", "templates/" + t.id); toast("Template deleted"); viewBillboards(); } }]);
    if (b.dataset.act === "edit") {
      const lines = t.questions.map((q) => [q.q, q.a, ...q.wrong].join(" | ")).join("\n");
      return dialog("Name, topic and questions", `<label class="f">Template name<input type="text" id="tName" maxlength="60" value="${esc(t.name)}"></label>
        <label class="row"><input type="checkbox" id="tTopic" ${t.topic ? "checked" : ""}> A trivia topic: solo players and group links can pick it, and see these boards and questions</label>
        <label class="f">Questions, one per line: question | right answer | wrong answer | another wrong answer (up to 60)<textarea id="tQs" rows="10" spellcheck="true">${esc(lines)}</textarea></label>
        <p class="muted small">The road splits into at most 3 roads, so each question has the right answer and one or two wrong ones.</p>`,
        [{ label: "Cancel", cls: "ghost" }, { label: "Save", run: async () => {
          const qs = $("tQs").value.split("\n").map((l) => l.split("|").map((x) => x.trim())).filter((p) => p.length >= 3 && p[0] && p[1]).map((p) => ({ q: p[0], a: p[1], wrong: p.slice(2).filter(Boolean) }));
          await api("PATCH", "templates/" + t.id, { name: $("tName").value.trim() || t.name, topic: $("tTopic").checked, questions: qs }); toast("Saved"); viewBillboards(); } }]);
    }
  };
  $("lib").onclick = (e) => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const x = byId.get(b.closest("[data-id]").dataset.id);
    if (b.dataset.act === "edit") return pictureDialog(x);
    dialog("Delete this picture?", `<p>“${esc(x.name)}” will be deleted for good${x.uses ? ` and taken off the ${x.uses} board${x.uses === 1 ? "" : "s"} it's on (they go back to text)` : ""}. This can't be undone.</p>`,
      [{ label: "Cancel", cls: "ghost" }, { label: "Delete picture", cls: "danger", run: async () => { await api("DELETE", "images/" + x.id); toast("Picture deleted"); viewBillboards(); } }]);
  };
}

// Make the file small enough before sending: at most 2048 px on the long side, WebP when the browser can, else PNG/JPEG.
async function prepare(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error(`${file.name}: only PNG, JPEG or WebP.`);
  const im = await loadImg(URL.createObjectURL(file));
  const k = Math.min(1, 2048 / Math.max(im.width, im.height));
  const w = Math.round(im.width * k), h = Math.round(im.height * k);
  if (k === 1 && file.size <= 1.5 * 1024 * 1024) return { blob: file, w, h };
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  cv.getContext("2d").drawImage(im, 0, 0, w, h);
  const enc = (type, q) => new Promise((res) => cv.toBlob(res, type, q));
  let blob = await enc("image/webp", 0.88);
  if (!blob || blob.type !== "image/webp") blob = await enc(file.type === "image/png" ? "image/png" : "image/jpeg", 0.88);
  if (!blob) throw new Error(`${file.name}: couldn't shrink this picture.`);
  if (blob.size > 3 * 1024 * 1024) throw new Error(`${file.name}: still over 3 MB after shrinking. Try a smaller picture.`);
  return { blob, w, h };
}
async function uploadFiles(files) {
  let ok = 0;
  for (const [n, file] of files.entries()) {
    $("uplStatus").textContent = `Uploading ${n + 1} of ${files.length}: ${file.name}…`;
    try {
      const { blob, w, h } = await prepare(file);
      const q = new URLSearchParams({ name: file.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 60), w, h, fit: "fill", bg: "#ffffff" });
      const r = await fetch("/api/admin/images?" + q, { method: "POST", headers: { authorization: "Bearer " + KEY, "content-type": blob.type }, body: blob });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`${file.name}: ${d.error || "upload failed (" + r.status + ")"}`);
      ok++;
    } catch (e) { fail(e); }
  }
  $("uplStatus").textContent = ok ? `${ok} picture${ok === 1 ? "" : "s"} uploaded.` : "";
  if (ok) await viewBillboards();
}
function pictureDialog(x) {
  dialog("Edit picture", `
    <label class="f">Name<input type="text" name="pname" maxlength="60" value="${esc(x.name)}"></label>
    <fieldset><legend>How it sits on the board</legend>
      <label class="row"><input type="radio" name="fit" value="fill" ${x.fit !== "whole" ? "checked" : ""}> Fill the board (edges may be cropped)</label>
      <label class="row"><input type="radio" name="fit" value="whole" ${x.fit === "whole" ? "checked" : ""}> Show the whole picture (good for logos)</label>
      <label class="row">Background colour <input type="color" name="bg" value="${esc(x.bg || "#ffffff")}" aria-label="Background colour"></label></fieldset>
    <div><p class="muted small">Lekki Run board (about 8 : 3)</p><canvas id="pvL" width="512" height="190" class="preview"></canvas></div>`, [
    { label: "Cancel", cls: "ghost" },
    { label: "Save", run: async () => {
      const f = $("dlgForm");
      await api("PATCH", "images/" + x.id, { name: f.elements.pname.value, fit: f.querySelector("[name=fit]:checked").value, bg: f.elements.bg.value });
      toast("Picture saved"); viewBillboards();
    } },
  ]);
  loadImg("/api/media/" + x.id).then((im) => {
    const draw = () => { const f = $("dlgForm"), fit = f.querySelector("[name=fit]:checked")?.value, bg = f.elements.bg?.value; drawBoard($("pvL"), im, fit, bg); };
    $("dlgForm").oninput = draw; draw();
  }).catch(() => {});
}

// ═════════════ Questions ═════════════
let CATL = { know: "Knowledge", team: "Teamwork", values: "Values", speed: "Speed" };
const CATK = ["know", "team", "values"], catOf = (c) => (CATK.includes(c) ? c : "know");
async function loadCats() { try { CATL = (await api("GET", "categories")).labels; } catch {} return CATL; }
async function viewQuestions() {
  await Promise.all([loadBank(), loadCats()]);
  if (tab !== "questions") return;
  const main = $("main"), count = (k) => bank.filter((q) => catOf(q.category) === k).length;
  main.innerHTML = `
    <div class="toolbar"><button class="btn" id="newQ" type="button">+ Add a question</button>
      ${bank.length ? "" : `<button class="btn ghost" id="seedQ" type="button">Load the starter questions</button>`}
      <input type="search" id="qfilter" placeholder="Search ${bank.length} questions" aria-label="Search questions" style="max-width:280px">
      <select id="qcat" aria-label="Show category" style="width:auto"><option value="">All categories</option>${CATK.map((k) => `<option value="${k}">${esc(CATL[k])} (${count(k)})</option>`).join("")}</select></div>
    <div class="card"><p class="small"><b>Answers:</b> 2 or 3 per question. At each question the road splits into one road per answer: keep left, straight on, keep right. On Third Mainland Bridge there is room for 2 roads only, so the race puts 2-answer questions there first; if a 3-answer question still lands on the bridge, one wrong answer is left out (never the right one).</p>
      <p class="small"><b>How many fit a race:</b> Short 2, Medium 4, Full route 7, Long 16. Extra questions picked for a race are not asked.</p>
      <details><summary class="small">Category names</summary><div class="grid2">${[...CATK, "speed"].map((k) => `<label class="f">${k === "speed" ? "Score for speed (not a question category)" : "Category"}<input type="text" maxlength="30" data-cat="${k}" value="${esc(CATL[k])}"></label>`).join("")}</div>
        <button class="btn ghost small" id="saveCats" type="button">Save names</button> <span class="muted small">Used on the leaderboard and in race history. Every question's points count towards its category.</span></details></div>
    <div class="qlist" id="qlist">${bank.length ? bank.map(qRow).join("") : `<div class="card empty">No questions yet.</div>`}</div>`;
  $("newQ").onclick = () => questionDialog();
  if ($("seedQ")) $("seedQ").onclick = async () => { try { const d = await api("POST", "questions/seed"); toast(`Added ${d.added} questions`); viewQuestions(); } catch (e) { fail(e); } };
  $("saveCats").onclick = async () => { try { CATL = (await api("PUT", "categories", { labels: Object.fromEntries([...main.querySelectorAll("[data-cat]")].map((i) => [i.dataset.cat, i.value])) })).labels; toast("Names saved"); viewQuestions(); } catch (e) { fail(e); } };
  const filter = () => { const t = $("qfilter").value.toLowerCase(), c = $("qcat").value; for (const el of $("qlist").children) if (el.dataset.text) el.hidden = (t && !el.dataset.text.includes(t)) || (c && el.dataset.cat !== c); };
  $("qfilter").oninput = filter; $("qcat").onchange = filter;
  $("qlist").onclick = async (e) => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const q = bank.find((x) => x.id === b.closest("[data-id]").dataset.id);
    if (b.dataset.act === "edit") questionDialog(q);
    if (b.dataset.act === "delete") dialog("Delete this question?", `<p>${esc(q.q)}</p><p class="muted">Races that already picked it keep their copy until you edit them.</p>`,
      [{ label: "Cancel", cls: "ghost" }, { label: "Delete question", cls: "danger", run: async () => { await api("DELETE", "questions/" + q.id); toast("Question deleted"); viewQuestions(); } }]);
  };
}
function qRow(q) {
  const c = catOf(q.category);
  return `<div class="card q" data-id="${q.id}" data-cat="${c}" data-text="${esc((q.q + " " + q.answers.join(" ") + " " + CATL[c]).toLowerCase())}">
    <div><strong>${esc(q.q)}</strong> <span class="pill">${esc(CATL[c])}</span>${q.answers.length > 3 ? ` <span class="pill warn" title="Edit it and keep 3 answers">4 answers: only 3 are used</span>` : ""}
      <div class="ans">${q.answers.map((a, i) => `<span class="${i === q.correct ? "right" : ""}">${i === q.correct ? "✓ " : ""}${esc(a)}</span>`).join("")}</div></div>
    <div class="row"><button class="btn ghost small" data-act="edit" type="button">Edit</button><button class="btn danger small" data-act="delete" type="button">Delete</button></div></div>`;
}
function questionDialog(q) {
  const answers = q?.answers?.length ? [...q.answers] : ["", ""];
  const correct = q?.correct ?? 0, cat = catOf(q?.category);
  const ansRow = (a, i) => `<div class="answer"><input type="radio" name="correct" value="${i}" ${i === correct ? "checked" : ""} aria-label="Answer ${i + 1} is the right one">
    <input type="text" name="ans" maxlength="60" value="${esc(a)}" placeholder="Answer ${i + 1}" aria-label="Answer ${i + 1}"><button class="icon-btn" type="button" data-rm aria-label="Remove answer ${i + 1}">✕</button></div>`;
  dialog(q ? "Edit question" : "Add a question", `
    <label class="f">Question<textarea name="q" maxlength="140" required>${esc(q?.q || "")}</textarea></label>
    <label class="f">Category<select name="category">${CATK.map((k) => `<option value="${k}" ${k === cat ? "selected" : ""}>${esc(CATL[k])}</option>`).join("")}</select>
      <span class="muted small">A right answer adds 100 points to this category on the leaderboard; a wrong one takes 30 off.</span></label>
    <fieldset><legend>Answers — tick the right one</legend><div class="answers" id="answers">${answers.map(ansRow).join("")}</div>
      <button class="btn ghost small" type="button" id="addAns">+ Add answer</button>
      <p class="muted small">2 or 3 answers (one road each), up to 60 characters. Short answers read better on the road sign.${answers.length > 3 ? " <b>This question has 4: remove one, or saving keeps the right answer and the first two others.</b>" : ""}</p></fieldset>`, [
    { label: "Cancel", cls: "ghost" },
    { label: q ? "Save" : "Add question", run: async () => {
      const f = $("dlgForm");
      const list = [...f.querySelectorAll("[name=ans]")].map((i) => i.value.trim());
      const ci = +(f.querySelector("[name=correct]:checked")?.value ?? 0);
      if (!list[ci]) { toast("The answer marked right is empty."); return false; }
      const kept = list.map((a, i) => ({ a, right: i === ci })).filter((x) => x.a);
      if (kept.length < 2) { toast("Add at least 2 answers."); return false; }
      const body = { q: f.elements.q.value, category: f.elements.category.value, answers: kept.map((x) => x.a), correct: kept.findIndex((x) => x.right) };
      if (q) await api("PUT", "questions/" + q.id, body); else await api("POST", "questions", body);
      toast(q ? "Question saved" : "Question added"); viewQuestions();
    } },
  ]);
  const box = $("answers");
  const renum = () => { [...box.children].forEach((row, i) => { row.querySelector("[name=correct]").value = i; }); $("addAns").hidden = box.children.length >= 3; for (const b of box.querySelectorAll("[data-rm]")) b.disabled = box.children.length <= 2; };
  $("addAns").onclick = () => { if (box.children.length < 3) { box.insertAdjacentHTML("beforeend", ansRow("", box.children.length).replace("checked", "")); renum(); box.lastElementChild.querySelector("[name=ans]").focus(); } };
  box.onclick = (e) => { const b = e.target.closest("[data-rm]"); if (b && box.children.length > 2) { const wasRight = b.parentElement.querySelector("[name=correct]").checked; b.parentElement.remove(); if (wasRight) box.querySelector("[name=correct]").checked = true; renum(); } };
  renum();
}

// ═════════════ Versions (rollback) ═════════════
// Lives in a separate small app, so it still works after switching the game back to a version that had no Versions page.
const RELEASES = "";
async function viewVersions() {
  const main = $("main"); main.innerHTML = `<p class="muted">Loading…</p>`;
  const r = await fetch(RELEASES + "/api/versions", { headers: { authorization: "Bearer " + KEY } }).catch(() => null);
  const d = r ? await r.json().catch(() => ({})) : { error: "Couldn't reach the versions service." };
  if (tab !== "versions") return;
  const direct = `<p class="muted small">If this admin site ever stops working, open the versions page directly: <a href="${RELEASES}/#k=${KEY}" target="_blank" rel="noopener noreferrer">${RELEASES.replace("https://", "")}</a> (keep that link private, it carries your key).</p>`;
  if (!r || !r.ok) {
    main.innerHTML = `<div class="card"><p>${esc(d.error || "Couldn't load the versions.")}</p>${d.setup ? `<p class="muted">To switch it on (owner, once): in the Cloudflare dashboard go to My Profile › API Tokens › Create Token › Custom token, give it <b>Account › Workers Scripts › Edit</b> for your account, then in the project folder run <code>cd releases && npx wrangler secret put CF_API_TOKEN</code> and paste the token.</p>` : ""}</div>${direct}`;
    return;
  }
  const racing = Object.values(status).some((x) => ["countdown", "racing"].includes(x?.status?.phase));
  main.innerHTML = `<p class="muted">Every version of the game, newest first, with what it added. ${d.me.owner ? "Switch to an older one if something new isn't working; you can switch forward again at any time." : "Only the owner can switch versions."} Saved data (questions, songs, pictures, race history) is kept either way.</p>
    ${racing ? `<div class="card"><b>A race is running now.</b> Switching versions may drop the players in it.</div>` : ""}
    <div class="stack" id="vers">${d.versions.map((v) => `<article class="card"><div class="row"><b>Version ${v.number}</b>${v.live ? `<span class="pill ok">Live now</span>` : ""}<span class="muted small">${new Date(v.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span><span class="grow"></span>
      ${d.me.owner && !v.live ? `<button class="btn ghost small" data-v="${v.id}" data-n="${v.number}" type="button">Switch to this version</button>` : ""}</div>
      <div><strong>${esc(v.title)}</strong></div>${v.added.length ? `<ul>${v.added.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}</article>`).join("")}</div>${direct}`;
  $("vers").onclick = (e) => {
    const b = e.target.closest("[data-v]"); if (!b) return;
    dialog(`Switch to version ${b.dataset.n}?`, `<p>The live game and this admin site change to version ${b.dataset.n} within a few seconds. Anyone in a race now may be dropped. Your data stays. You can switch back at any time from this page (or the direct link below it).</p>`,
      [{ label: "Cancel", cls: "ghost" }, { label: "Switch version", run: async () => {
        const res = await fetch(RELEASES + "/api/rollback", { method: "POST", headers: { authorization: "Bearer " + KEY, "content-type": "application/json" }, body: JSON.stringify({ versionId: b.dataset.v }) });
        const x = await res.json().catch(() => ({})); if (!res.ok) throw new Error(x.error || "Couldn't switch.");
        toast(`Version ${b.dataset.n} is live. Reloading…`); setTimeout(() => location.reload(), 2500);
      } }]);
  };
}

// ═════════════ Music ═════════════
// Songs (the library) and the play order. A song can be in the play order more than once, e.g. play A twice, then B, then A again.
async function viewMusic() {
  const [{ songs }, { items }] = await Promise.all([api("GET", "songs"), api("GET", "playlist")]);
  if (tab !== "music") return;
  const mb = (n) => (n / 1048576).toFixed(1) + " MB";
  let order = items.map((x) => ({ songId: x.songId, name: x.name, plays: x.plays }));
  const save = async (msg = "Play order saved") => { const d = await api("PUT", "playlist", { items: order }); order = d.items.map((x) => ({ songId: x.songId, name: x.name, plays: x.plays })); drawOrder(); toast(msg); };
  $("main").innerHTML = `
    <section class="stack" aria-labelledby="ordH">
      <div class="toolbar"><h2 id="ordH" class="h2">Play order</h2><span class="muted small">Players hear these from the top, each as many times in a row as set, then the list starts again. Add the same song more than once to bring it back later. Players can turn music off (B) or lower it under Volume. Changes reach players the next time they open the game.</span></div>
      <ol class="songs" id="order"></ol>
    </section>
    <section class="stack" aria-labelledby="libH">
      <div class="toolbar"><h2 id="libH" class="h2">Songs</h2><label class="btn" for="songUpl">+ Upload songs</label><input type="file" id="songUpl" accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/wav,audio/flac,.mp3,.m4a,.ogg,.wav,.flac" multiple class="visually-hidden">
        <span class="muted small">MP3, M4A, OGG, WAV or FLAC, up to 20 MB each. Use only songs you have the right to play. New songs go on the end of the play order.</span></div>
      <div id="songStatus" class="muted small" role="status" aria-live="polite"></div>
      <datalist id="songKinds">${[...new Set(songs.map((x) => x.kind).filter(Boolean))].map((k) => `<option value="${esc(k)}">`).join("")}</datalist>
      <p class="muted small">Give songs a type (for example Afrobeats, Highlife or Lo-fi) and solo players can choose to hear only that type, under More settings.</p>
      <ul class="songs" id="songs">${songs.length ? songs.map((x) => `<li class="card song" data-id="${x.id}">
        <input type="text" data-f="name" maxlength="80" value="${esc(x.name)}" aria-label="Song name">
        <input type="text" data-f="kind" maxlength="30" value="${esc(x.kind || "")}" placeholder="Type, e.g. Afrobeats" list="songKinds" aria-label="Type of music for ${esc(x.name)}" style="max-width:170px">
        <audio controls preload="none" src="/api/song/${x.id}" aria-label="Listen to ${esc(x.name)}"></audio>
        <span class="muted small">${mb(x.size)}</span><span class="grow"></span>
        <button class="btn ghost small" data-act="add" type="button">+ Add to play order</button>
        <button class="btn danger small" data-act="del" type="button">Delete</button></li>`).join("") : `<li class="card empty">No songs yet. Upload some and they will play during races.</li>`}</ul>
    </section>`;
  function drawOrder() {
    $("order").innerHTML = order.length ? order.map((x, n) => `<li class="card song" data-n="${n}"><span class="pill">${n + 1}</span><strong class="grow">${esc(x.name)}</strong>
      <label class="row small">Plays <input type="number" data-f="plays" min="1" max="20" value="${x.plays}" aria-label="Times ${esc(x.name)} plays in a row at place ${n + 1}" style="width:64px"> time${x.plays === 1 ? "" : "s"} in a row</label>
      <button class="btn ghost small" data-act="up" type="button" ${n ? "" : "disabled"} aria-label="Move place ${n + 1} up">↑</button>
      <button class="btn ghost small" data-act="down" type="button" ${n < order.length - 1 ? "" : "disabled"} aria-label="Move place ${n + 1} down">↓</button>
      <button class="btn ghost small" data-act="dup" type="button" aria-label="Add ${esc(x.name)} again at the end">Again at the end</button>
      <button class="btn ghost small" data-act="rm" type="button" aria-label="Take place ${n + 1} out of the play order">Remove</button></li>`).join("")
      : `<li class="card empty">Nothing in the play order, so races are silent. Add songs from the list below.</li>`;
  }
  drawOrder();
  $("order").onchange = async (e) => { const li = e.target.closest("[data-n]"); if (!li || e.target.dataset.f !== "plays") return; order[+li.dataset.n].plays = Math.max(1, Math.min(20, +e.target.value || 1)); try { await save("Saved"); } catch (err) { fail(err); } };
  $("order").onclick = async (e) => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const n = +b.closest("[data-n]").dataset.n, act = b.dataset.act;
    if (act === "up" || act === "down") { const j = act === "up" ? n - 1 : n + 1; [order[n], order[j]] = [order[j], order[n]]; }
    else if (act === "dup") order.push({ ...order[n] });
    else if (act === "rm") order.splice(n, 1);
    try { await save(act === "dup" ? `“${order[order.length - 1].name}” added again at the end` : act === "rm" ? "Taken out of the play order" : "Play order saved"); $("order").querySelector(`[data-n="${act === "up" ? n - 1 : act === "down" ? n + 1 : n}"] [data-act="${act}"]`)?.focus(); } catch (err) { fail(err); }
  };
  $("songUpl").onchange = async (e) => {
    let ok = 0; const files = [...e.target.files];
    for (const [n, file] of files.entries()) {
      $("songStatus").textContent = `Uploading ${n + 1} of ${files.length}: ${file.name}…`;
      try {
        if (file.size > 20 * 1048576) throw new Error(`${file.name}: over 20 MB.`);
        const r = await fetch("/api/admin/songs?" + new URLSearchParams({ name: file.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 80) }), { method: "POST", headers: { authorization: "Bearer " + KEY, "content-type": file.type || "application/octet-stream" }, body: file });
        const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${file.name}: ${d.error || "upload failed (" + r.status + ")"}`); ok++;
      } catch (err) { fail(err); }
    }
    $("songStatus").textContent = ok ? `${ok} song${ok === 1 ? "" : "s"} uploaded.` : ""; if (ok) viewMusic();
  };
  $("songs").onchange = async (e) => {
    const li = e.target.closest("[data-id]"), f = e.target.dataset.f; if (!["name", "kind"].includes(f) || !li) return;
    try { await api("PATCH", "songs/" + li.dataset.id, { [f]: e.target.value }); toast("Saved"); viewMusic(); } catch (err) { fail(err); }
  };
  $("songs").onclick = async (e) => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const x = songs.find((y) => y.id === b.closest("[data-id]").dataset.id);
    if (b.dataset.act === "add") { order.push({ songId: x.id, name: x.name, plays: 1 }); try { await save(`“${x.name}” added to the end of the play order`); } catch (err) { fail(err); } return; }
    dialog("Delete this song?", `<p>“${esc(x.name)}” will be deleted for good and taken out of the play order everywhere it appears. This can't be undone.</p>`,
      [{ label: "Cancel", cls: "ghost" }, { label: "Delete song", cls: "danger", run: async () => { await api("DELETE", "songs/" + x.id); toast("Song deleted"); viewMusic(); } }]);
  };
}

// ═════════════ Cars ═════════════
async function viewCars() {
  const { cars } = await api("GET", "cars");
  if (tab !== "cars") return;
  $("main").innerHTML = `<form class="card stack" id="carsForm">
    <p class="muted">These names show when players pick a car and in the driver list. Changes show the next time a player opens the game.</p>
    <table><thead><tr><th>Car</th><th>Name shown</th><th>Model</th></tr></thead><tbody>
    ${Object.entries(cars).map(([id, c]) => `<tr><td><img class="carpic" src="/cars/${id}.webp" alt="${esc(c.label)}" width="150" height="90" loading="lazy"><br><span class="pill">${id}</span></td><td><input type="text" name="${id}-label" maxlength="28" value="${esc(c.label)}" aria-label="Name for ${id}"></td><td><input type="text" name="${id}-model" maxlength="40" value="${esc(c.model)}" aria-label="Model for ${id}"></td></tr>`).join("")}
    </tbody></table><div class="row"><button class="btn" type="submit">Save car names</button></div></form>`;
  $("carsForm").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, out = {};
    for (const id of Object.keys(cars)) out[id] = { label: f.elements[id + "-label"].value, model: f.elements[id + "-model"].value };
    try { await api("PUT", "cars", { cars: out }); toast("Car names saved"); } catch (err) { fail(err); }
  };
}

// ═════════════ Admins ═════════════
async function viewAdmins() {
  const { admins } = await api("GET", "admins");
  if (tab !== "admins") return;
  $("main").innerHTML = `
    <div class="toolbar"><button class="btn" id="invite" type="button">+ Invite an admin</button>
      <span class="muted small">Each admin gets their own private link. ${ME.owner ? "Delete a link and it stops working at once." : "Only the owner can remove admins."}</span></div>
    <div class="card"><table><thead><tr><th>Name</th><th>Invited by</th><th>Last used</th><th></th></tr></thead><tbody>
      <tr><td><strong>Owner</strong> <span class="pill">you${ME.owner ? "" : "r owner"}</span></td><td>—</td><td>—</td><td></td></tr>
      ${admins.map((a) => `<tr data-id="${a.id}"><td>${esc(a.name)}</td><td>${esc(a.created_by || "")}</td><td>${ago(a.last_seen)}</td><td>${ME.owner ? `<button class="btn danger small" data-act="rm" type="button">Delete link</button>` : ""}</td></tr>`).join("")}
    </tbody></table></div>`;
  $("invite").onclick = () => dialog("Invite an admin", `<label class="f">Their name<input type="text" name="aname" maxlength="40" placeholder="e.g. Yewande (HR)" required></label>
    <p class="muted small">You'll get a private link to send them. It's shown only once.</p>`, [
    { label: "Cancel", cls: "ghost" },
    { label: "Create link", run: async () => {
      const name = $("dlgForm").elements.aname.value.trim();
      if (!name) { toast("Add their name."); return false; }
      const d = await api("POST", "admins", { name });
      const link = `${location.origin}/admin/#k=${d.key}`;
      setTimeout(() => dialog(`Link for ${name}`, `<p>Send this to ${esc(name)} privately (Teams chat or email). Anyone with it can run the admin site. It won't be shown again.</p>
        <div class="linkbox"><input type="text" readonly class="secret" value="${link}" id="newLink" aria-label="Admin link"><button class="btn ghost small" type="button" id="cpy">Copy</button></div>`,
        [{ label: "Done" }]), 0);
      setTimeout(() => { $("cpy").onclick = async () => { await navigator.clipboard.writeText(link); toast("Link copied"); }; $("newLink").select(); viewAdmins(); }, 10);
    } },
  ]);
  $("main").onclick = (e) => {
    const b = e.target.closest("[data-act=rm]"); if (!b) return;
    const a = admins.find((x) => x.id === b.closest("[data-id]").dataset.id);
    dialog("Delete this admin link?", `<p>${esc(a.name)}'s link stops working at once. You can invite them again later with a new link.</p>`,
      [{ label: "Cancel", cls: "ghost" }, { label: "Delete link", cls: "danger", run: async () => { await api("DELETE", "admins/" + a.id); toast("Link deleted"); viewAdmins(); } }]);
  };
}

// ── start ──
(async () => {
  if (!KEY) return showGate();
  try {
    const d = await api("GET", "me");
    ME = d.me; OPT = d.options;
    $("whoami").textContent = `Signed in as ${ME.name}`;
    $("gate").hidden = true; $("app").hidden = false;
    go();
  } catch {}
})();

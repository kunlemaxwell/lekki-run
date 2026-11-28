// Lekki Run — the real route from Iyana-Oworo to the finish, in high detail, with Lagos traffic.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createRoad, newCar, stepCar, autopilot, STEP, NAMES, BOOTHS, CAR, roadClear, lekkiSpots } from "./sim.js";
import { createPipeline, asphaltMaterial, canvasTex, groundTex, pavingTex, waterMaterial, facade, Sound, createSparks } from "/hifi/hifi.js";
import { CARS, DEFAULT_CAR, createCar, nameTag, kitParts, person } from "/hifi/cars.js";
import { createTraffic, createRival, KINDS, ALL_JAMS, TRAFFIC_LEVELS } from "/hifi/traffic.js";
import { buildCourse, HAZARDS, ITEMS, DEFAULT_SETTINGS, PICK_LEN, QUIZ, QCOL, rng, shuffle, SPLIT, SLOTS, slotSides, slotEnd, spread, branchOff, courseBranches, routeAt, laneNow, ROUTE_WORD, ROUTE_ARROW, CATS } from "./course.js";
import { DEFAULT_QUESTIONS } from "./questions.js";
import { scorePlayer, rank, emptyEv, story, SCORE } from "./score.js";
import { joinRoom, hostKeyFor, playerId, DEVICE } from "./net.js";

const $ = (id) => document.getElementById(id);
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const SEC_COL = { ikeja: "#e11d48", express: "#f59e0b", bridge: "#2563eb", island: "#0d9488", vi: "#d97706", toll: "#dc2626", admiralty: "#7c3aed", streets: "#db2777" };

const CAT_NAMES = { ...CATS, speed: "Speed" };
// The long race has its own road (route-long.json: Ikeja first, then the usual route). A race link says which one
// (?route=long); solo practice remembers the length picked.
const QP = new URLSearchParams(location.search);
const SOLO = !QP.get("room"); // a solo game against computer drivers (no race link)
const LONG = QP.get("route") === "long" && !SOLO; // solo games are Medium or Full, so only race links use the long road
// Everything the page needs from the server, in one request. A solo game gets music and billboard pictures only while
// the game is under its daily request limit (set in the admin site); without them it makes no more requests.
const wantTopic = () => store.get("wg-topic") || "random"; // trivia for solo games: "random", a topic id, or "none"
const boot = fetch("/api/start" + (SOLO ? "?topic=" + encodeURIComponent(wantTopic()) : "?room=" + encodeURIComponent((QP.get("room") || "").toUpperCase()))).then((r) => (r.ok ? r.json() : null)).catch(() => null);
// Solo game settings, remembered on this device.
const intIn = (v, lo, hi, d) => { const n = parseInt(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const soloOpt = { opp: intIn(store.get("wg-opp"), 0, 10, 5), obs: ["low", "medium", "high"].includes(store.get("wg-obs")) ? store.get("wg-obs") : "medium", kind: store.get("wg-mkind") || "", order: store.get("wg-morder") === "shuffle" ? "shuffle" : "list" };
const data = await (await fetch(LONG ? "./route-long.json" : "./route.json")).json();
const road = createRoad(data);
const { N, x: RX, z: RZ, tx: TX, tz: TZ, y: RY, hw: HW, sections } = road;
const S = Object.fromEntries(sections.map((s) => [s.id, s]));
const at = (i, off, y = RY[i]) => new THREE.Vector3(RX[i] - TZ[i] * off, y, RZ[i] + TX[i] * off);
const headingAt = (i) => Math.atan2(-TX[i], -TZ[i]);
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pickOf = (a) => a[Math.floor(rnd() * a.length)];

// ── renderer, scene ──
const canvas = $("c");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(64, 1, 0.5, 3000);
const pipe = createPipeline(renderer, scene, camera);
const matCache = new Map();
const mat = (c, o = {}) => {
  const k = c + JSON.stringify(o); if (!matCache.has(k)) matCache.set(k, new THREE.MeshStandardMaterial({ color: c, roughness: o.r ?? 0.85, metalness: o.m ?? 0, side: o.ds ? THREE.DoubleSide : THREE.FrontSide }));
  return matCache.get(k);
};
const asMat = (m) => (typeof m === "string" ? mat(m, { ds: true }) : m);
const shade = (m, cast = true) => { m.castShadow = cast; m.receiveShadow = true; return m; };

// ── ribbons and walls along the road (with texture coordinates in metres) ──
function ribbon(from, to, offA, offB, yf, material, every = 1, tile = 8) {
  const pos = [], uv = [], idx = [];
  let n = 0;
  for (let i = from; i <= to; i += every) {
    const a = typeof offA === "function" ? offA(i) : offA, b = typeof offB === "function" ? offB(i) : offB, y = yf(i);
    pos.push(RX[i] - TZ[i] * a, y, RZ[i] + TX[i] * a, RX[i] - TZ[i] * b, y, RZ[i] + TX[i] * b);
    uv.push(a / tile, (i * 2) / tile, b / tile, (i * 2) / tile);
    if (n) idx.push(2 * n - 2, 2 * n, 2 * n - 1, 2 * n - 1, 2 * n, 2 * n + 1);
    n++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, asMat(material)); m.receiveShadow = true; scene.add(m); return m;
}
function wall(from, to, off, h, material, every = 1, y0 = (i) => RY[i], tile = 2) {
  const pos = [], uv = [], idx = []; let n = 0;
  for (let i = from; i <= to; i += every) {
    const o = typeof off === "function" ? off(i) : off, X = RX[i] - TZ[i] * o, Z = RZ[i] + TX[i] * o, y = y0(i);
    pos.push(X, y, Z, X, y + h, Z); uv.push((i * 2) / tile, 0, (i * 2) / tile, 1);
    if (n) idx.push(2 * n - 2, 2 * n, 2 * n - 1, 2 * n - 1, 2 * n, 2 * n + 1);
    n++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const m = shade(new THREE.Mesh(g, asMat(material))); scene.add(m); return m;
}
const B = S.bridge, onLand = (i) => i < B.from || i > B.to - 2;
// Land before the bridge: only on the long route (it starts in Ikeja). PRE(a, b) = that stretch less a samples at the start and b at the end.
const PRE = (a, b) => (B.from > 0 ? [[a, B.from - b]] : []);
// Places where a question can split the road (course.js SLOTS). The land beside them is kept free for the side roads:
// no kerb, pavement, bridge wall, lamp, tree, person or building there. Each race draws its side roads, or fills the gap.
const SPAN = SLOTS.map((a) => ({ a, from: a + SPLIT.mouth - 2, to: slotEnd(a) - SPLIT.mouth + 2, sides: slotSides(a) }));
const inSplit = (i, side) => SPAN.find((q) => i >= q.from - 3 && i <= q.to + 3 && (side === undefined || q.sides.includes(Math.sign(side))));
const runs = (from, to, side) => { const out = []; let p = from; for (const q of SPAN) { if (!q.sides.includes(side) || q.to < from || q.from > to) continue; if (q.from - 1 >= p) out.push([p, q.from - 1]); p = q.to + 1; } if (p <= to) out.push([p, to]); return out; };
const splitPts = []; // the ground a side road can cover, for keeping buildings away
for (const q of SPAN) for (const sd of q.sides) for (let i = q.a + SPLIT.mouth; i <= slotEnd(q.a) - SPLIT.mouth; i += 3) { const k = spread(q.a, i), o = sd * (HW[i] - 2.6 + (SPLIT.gap + 2.6) * k); splitPts.push([RX[i] - TZ[i] * o, RZ[i] + TX[i] * o]); }
const splitClear = (px, pz, margin) => splitPts.every(([x, z]) => Math.hypot(x - px, z - pz) >= margin + SPLIT.sw + SPLIT.wig + 3);
const roadY = (i) => RY[i] + (onLand(i) ? 0.03 : 0);
const asphalt = asphaltMaterial(), concrete = mat("#c4c6c8", { r: 0.92, ds: true }), paint = mat("#f1f3f5", { r: 0.6, ds: true });
const kerbMat = new THREE.MeshStandardMaterial({ map: canvasTex(64, 8, (g) => { g.fillStyle = "#e9e9e6"; g.fillRect(0, 0, 64, 8); g.fillStyle = "#17181a"; g.fillRect(0, 0, 32, 8); }), roughness: 0.8, side: THREE.DoubleSide });

// water, land
const waterMat = waterMaterial();
const water = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000), waterMat);
water.rotation.x = -Math.PI / 2; water.position.y = -0.6; water.receiveShadow = true; scene.add(water);
const ground = new THREE.MeshStandardMaterial({ map: groundTex("#8f8a6c", ["#7d8a55", "#a39a78", "#6f7a4c", "#b3aa8a"]), roughness: 1, side: THREE.DoubleSide });
ribbon(B.to - 40, N - 1, -300, 300, () => -0.02, ground, 2, 14);
if (B.from > 0) ribbon(0, B.from + 40, -300, 300, () => -0.02, ground, 2, 14); else ribbon(0, 40, -200, 200, () => -0.02, ground, 2, 14);

// our carriageway, edge lines, pavements
ribbon(0, N - 1, (i) => -HW[i], (i) => HW[i], roadY, asphalt);
ribbon(0, N - 1, (i) => HW[i] - 0.6, (i) => HW[i] - 0.4, (i) => roadY(i) + 0.02, paint);
ribbon(0, N - 1, (i) => -HW[i] + 0.4, (i) => -HW[i] + 0.6, (i) => roadY(i) + 0.02, mat("#f2c230", { r: 0.6, ds: true }));
const paving = new THREE.MeshStandardMaterial({ map: pavingTex(), roughness: 0.9, side: THREE.DoubleSide });
const pavement = (s, a, b) => ribbon(a, b, (i) => s * (HW[i] + 0.3), (i) => s * (HW[i] + 5), () => 0.16, paving, 1, 3);
for (const s of [-1, 1]) for (const [a, b] of [...runs(B.to - 2, N - 1, s), ...(B.from > 0 ? runs(0, B.from + 1, s) : [])]) pavement(s, a, b);
// bridge: second carriageway on the left, median barrier, parapets, deck underside, piers
const opp = (i) => -HW[i] - 2;
ribbon(B.from, B.to, (i) => opp(i) - 2 * HW[i], opp, (i) => RY[i], asphalt);
ribbon(B.from, B.to, (i) => -HW[i], opp, (i) => RY[i] + 0.01, concrete);
ribbon(B.from, B.to, (i) => opp(i) - 2 * HW[i] - 0.6, (i) => HW[i] + 0.6, (i) => RY[i] - 0.9, concrete, 2);
const parapet = (a, b, off, h = 1.1) => [wall(a, b, off, h, concrete), ribbon(a, b, (i) => off(i) - 0.18, (i) => off(i) + 0.18, (i) => RY[i] + h, concrete)];
for (const [a, b] of runs(B.from, B.to, 1)) { parapet(a, b, (i) => HW[i] + 0.4); wall(a, b, (i) => HW[i] + 0.6, -0.9, concrete, 2); } // right-hand wall, open where a side road can leave
parapet(B.from, B.to, (i) => -HW[i] - 1, 0.9); parapet(B.from, B.to, (i) => opp(i) - 2 * HW[i] - 0.4);
wall(B.from, B.to, (i) => opp(i) - 2 * HW[i] - 0.6, -0.9, concrete, 2);
// land: black-and-white kerbs both sides
const kerb = (a, b, off) => wall(a, b, off, 0.18, kerbMat, 1, undefined, 4);
for (const s of [-1, 1]) for (const [a, b] of [...runs(B.to - 2, N - 1, s), ...(B.from > 0 ? runs(0, B.from + 1, s) : [])]) kerb(a, b, (i) => s * (HW[i] + 0.3));

// ── instanced bits ──
const dummy = new THREE.Object3D(), tmpC = new THREE.Color();
function instances(list, geo, material, perColor, cast = false) {
  const m = new THREE.InstancedMesh(geo, typeof material === "string" ? mat(material) : material, list.length);
  list.forEach((o, k) => {
    dummy.position.set(o.x, o.y, o.z); dummy.rotation.set(0, o.r || 0, 0); dummy.scale.set(o.sx || 1, o.sy || 1, o.sz || 1); dummy.updateMatrix();
    m.setMatrixAt(k, dummy.matrix);
    if (perColor) m.setColorAt(k, tmpC.set(o.c));
  });
  m.castShadow = cast; m.receiveShadow = true; scene.add(m); return m;
}
const box = new THREE.BoxGeometry(1, 1, 1);
// lane dashes
const dashes = [];
for (let i = 4; i < N - 4; i += 6) {
  const n = Math.max(2, Math.floor((2 * HW[i]) / 4.2));
  for (let k = 1; k < n; k++) {
    const o = -HW[i] + (k * 2 * HW[i]) / n, p = at(i, o, roadY(i) + 0.03);
    dashes.push({ x: p.x, y: p.y, z: p.z, r: headingAt(i), sx: 0.16, sy: 0.02, sz: 4 });
  }
}
instances(dashes, box, mat("#eef0f2", { r: 0.55 }));
// bridge piers; street lamps with an arm and a lamp head
const piers = [], poles = [], arms = [], heads = [];
for (let i = B.from + 20; i < B.to - 10; i += 15) {
  if (RY[i] < 1.5) continue;
  const left = opp(i) - 2 * HW[i] - 0.6, right = HW[i] + 0.6, mid = (left + right) / 2, p = at(i, mid, 0);
  piers.push({ x: p.x, y: (RY[i] - 0.9 - 0.6) / 2 - 0.3, z: p.z, r: headingAt(i), sx: right - left - 2, sy: RY[i] - 0.3, sz: 1.6 });
}
for (let i = 10; i < N - 10; i += 20) {
  if (onLand(i) && inSplit(i, 1)) continue;
  const o = onLand(i) ? HW[i] + 1.2 : -HW[i] - 1, p = at(i, o), q = at(i, o - 1.4, RY[i] + 9.4), h = at(i, o - 2.7, RY[i] + 9.3);
  poles.push({ x: p.x, y: p.y + 4.75, z: p.z, sx: 0.2, sy: 9.5, sz: 0.2 });
  arms.push({ x: q.x, y: q.y, z: q.z, r: headingAt(i), sx: 3, sy: 0.12, sz: 0.12 }); heads.push({ x: h.x, y: h.y, z: h.z, r: headingAt(i), sx: 0.9, sy: 0.14, sz: 0.34 });
}
instances(piers, box, concrete, false, true);
instances(poles, box, mat("#5a626c", { r: 0.5, m: 0.6 }), false, true); instances(arms, box, mat("#5a626c", { r: 0.5, m: 0.6 })); instances(heads, box, mat("#e8eaed", { r: 0.4 }));

// scenery never lands on the road
const clear = roadClear(road), clearB = (x, z, m) => clear(x, z, m) && splitClear(x, z, m); // clearB: also off the side roads


// ── text panels (billboards, signs) ──
function textTex(lines, bg, fg, w = 512, h = 192, accent) {
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const g = cv.getContext("2d");
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  if (accent) { g.fillStyle = accent; g.fillRect(0, h - 18, w, 18); }
  g.fillStyle = fg; g.textAlign = "center"; g.textBaseline = "middle";
  const big = lines.length === 1 ? 64 : 52;
  lines.forEach((t, k) => {
    const size = k === 0 ? big : 30; g.font = `800 ${size}px system-ui, sans-serif`;
    while (g.measureText(t).width > w - 30 && g.font) { const s = parseInt(g.font.match(/(\d+)px/)[1]) - 2; g.font = `800 ${s}px system-ui, sans-serif`; }
    g.fillText(t, w / 2, lines.length === 1 ? h / 2 : 60 + k * 62);
  });
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 2; return t;
}
function panel(i, off, yUp, w, h, tex, face = 0) {
  const p = at(i, off, RY[i] + yUp);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
  m.position.copy(p); m.rotation.y = headingAt(i) + face; scene.add(m); return m;
}
function post(i, off, h, base = RY[i], w = 0.5) {
  const p = at(i, off, base + h / 2); const m = new THREE.Mesh(box, mat("#334155")); m.position.copy(p); m.scale.set(w, h, w); scene.add(m);
}
// Built-in text boards (boards with no picture from the admin site or a topic).
const ADS = [
  [["LEKKI RUN", "Iyana-Oworo to Lekki, through real Lagos roads"], "#1d4ed8", "#fff", "#93c5fd"],
  [["Third Mainland Bridge", "One of the longest bridges in Africa"], "#0f172a", "#fff", "#38bdf8"],
  [["Take the right road", "The road splits: pick the right answer"], "#0e7490", "#fff", "#67e8f9"],
  [["Mind the go-slow", "Slow-downs ahead · keep your eyes open"], "#b45309", "#fff", "#fcd34d"],
  [["Your picture here", "Put your own pictures on these boards"], "#7c3aed", "#fff", "#f0abfc"],
  [["Play with friends", "Make a group link and race together"], "#065f46", "#fff", "#6ee7b7"],
  [["Lagos Island", "Marina · Broad Street · Tafawa Balewa Square"], "#1e3a8a", "#fff", "#facc15"],
  [["Victoria Island", "Ozumba Mbadiwe · Ahmadu Bello Way"], "#be185d", "#fff", "#f9a8d4"],
  [["Lekki", "Toll gate ahead · keep left for the finish"], "#111827", "#fff", "#38bdf8"],
  [["Drive safe", "Keep to your lane · no phones at the wheel"], "#334155", "#fff", "#a5b4fc"],
];
const texCache = ADS.map(([l, bg, fg, ac]) => textTex(l, bg, fg, 512, 192, ac));
const adSpots = lekkiSpots(road, clear), adCount = {}, boards = [];
for (const sp of adSpots) if (inSplit(sp.i, sp.side) && !(sp.bridge && sp.side < 0)) { sp.off += sp.side * (SPLIT.gap + SPLIT.sw + SPLIT.wig + 14); sp.x = RX[sp.i] - TZ[sp.i] * sp.off; sp.z = RZ[sp.i] + TX[sp.i] * sp.off; } // boards stand back behind a side road
for (const sp of adSpots) {
  const { i, off, side, bridge } = sp;
  const base = bridge ? -0.6 : 0, top = RY[i] + 8;
  adCount[sp.sec] = (adCount[sp.sec] || 0) + 1;
  post(i, off - 3, top - base, base, 0.6); post(i, off + 3, top - base, base, 0.6);
  boards.push({ id: sp.id, mesh: panel(i, off, 8, 14, 5.2, texCache[sp.ad % texCache.length], side > 0 ? -0.25 : 0.25) });
}
// Pictures the admin placed on boards. Loaded after the scene is up; any failure keeps the text board.
let finishBoard = null; // made with the finish line below
// Put pictures on the boards (a board with none shows its built-in text board). Called again when a solo player picks
// another trivia topic, since each topic has its own boards.
const boardCache = new Map(); let finTex0 = null;
function applyBoards(d) {
  const map = d?.lekki || {};
  for (const b of boards) {
    b.tex0 ||= b.mesh.material.map;
    const img = map[b.id];
    if (!img) { b.mesh.material.map = b.tex0; b.mesh.material.needsUpdate = true; continue; }
    if (!boardCache.has(img.url)) boardCache.set(img.url, pictureTex(img, 1024, 380));
    boardCache.get(img.url).then((t) => { if (t && map === b.want) { b.mesh.material.map = t; b.mesh.material.needsUpdate = true; } });
    b.want = map;
  }
  if (finishBoard) {
    finTex0 ||= finishBoard.material.map;
    const fin = map.lfinish; // the finish-line banner
    if (!fin) { finishBoard.material.map = finTex0; finishBoard.material.needsUpdate = true; }
    else pictureTex(fin, 1024, 384).then((t) => { if (t) { finishBoard.material.map = t; finishBoard.material.needsUpdate = true; } });
  }
}
boot.then((x) => applyBoards(x?.billboards)).catch(() => {});
function pictureTex(img, w, h) {
  return new Promise((res) => {
    const im = new Image();
    im.onload = () => {
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      const g = cv.getContext("2d");
      g.fillStyle = img.bg || "#ffffff"; g.fillRect(0, 0, w, h);
      const k = img.fit === "whole" ? Math.min(w / im.width, h / im.height) : Math.max(w / im.width, h / im.height);
      g.drawImage(im, (w - im.width * k) / 2, (h - im.height * k) / 2, im.width * k, im.height * k);
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; res(t);
    };
    im.onerror = () => res(null);
    im.src = img.url;
  });
}

// ── buildings: real-looking fronts (windows that reflect the sky, balconies, weathering), roofs with water tanks ──
const FAC = { tower: facade("tower"), glass: facade("glass"), home: facade("home") };
const STYLE = { ikeja: ["home", "tower", "glass", "home"], express: ["home", "home", "tower"], island: ["tower", "tower", "glass"], vi: ["glass", "glass", "tower"], toll: ["home", "glass", "tower"], admiralty: ["home", "home", "tower"], streets: ["home"] };
const TINT = { tower: ["#ffffff", "#ece3d2", "#dfe5ea", "#f1e4cc", "#d8d2c6"], glass: ["#ffffff", "#c6e6dc", "#cdd9f2", "#ead9bd", "#b9c7d6"], home: ["#ffffff", "#f6e2c2", "#f2d0bd", "#dfe9d3", "#e6e0f0", "#fff1c4", "#e9e4da"] };
const HEIGHT = { ikeja: [7, 36], express: [6, 22], island: [16, 70], vi: [18, 78], toll: [8, 30], admiralty: [7, 20], streets: [6, 11] };
const bacc = {}; for (const k of ["tower", "glass", "home", "roof"]) bacc[k] = { pos: [], nor: [], uv: [], col: [], idx: [] };
const blds = [], tanks = [], roofBits = [], fences = [];
function addBuilding(style, p, r, w, d, h, tint, y0 = 0) {
  const cs = Math.cos(r), sn = Math.sin(r), c = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, z]) => [p.x + x * cs + z * sn, p.z - x * sn + z * cs]);
  const A = bacc[style], col = tmpC.set(tint), u0 = Math.floor(rnd() * 4) / 4, V = Math.max(1, Math.round(h / 3.25)) / 4;
  for (let k = 0; k < 4; k++) {
    const a = c[k], b = c[(k + 1) % 4], ex = b[0] - a[0], ez = b[1] - a[1], len = Math.hypot(ex, ez), U = Math.max(1, Math.round(len / 3)) / 4, n = A.pos.length / 3;
    A.pos.push(a[0], y0, a[1], b[0], y0, b[1], b[0], y0 + h, b[1], a[0], y0 + h, a[1]);
    for (let q = 0; q < 4; q++) { A.nor.push(ez / len, 0, -ex / len); A.col.push(col.r, col.g, col.b); }
    A.uv.push(u0, 0, u0 + U, 0, u0 + U, V, u0, V); A.idx.push(n, n + 2, n + 1, n, n + 3, n + 2);
  }
  const R = bacc.roof, n = R.pos.length / 3; for (const q of c) { R.pos.push(q[0], y0 + h, q[1]); R.nor.push(0, 1, 0); R.uv.push(0, 0); R.col.push(0.42, 0.42, 0.43); }
  R.idx.push(n, n + 2, n + 1, n, n + 3, n + 2);
}
function dress(style, p, r, w, d, h) { // roof clutter and the compound wall
  const rot = (x, z) => ({ x: p.x + x * Math.cos(r) + z * Math.sin(r), z: p.z - x * Math.sin(r) + z * Math.cos(r) });
  if (style === "home") { for (let k = 0; k < 1 + (rnd() < 0.5); k++) { const q = rot((rnd() - 0.5) * (w - 3), (rnd() - 0.5) * (d - 3)); tanks.push({ x: q.x, y: h + 1.5, z: q.z, c: rnd() < 0.7 ? "#111315" : "#1d4f8a" }); roofBits.push({ x: q.x, y: h + 0.35, z: q.z, r, sx: 1.9, sy: 0.7, sz: 1.9, c: "#7c7f84" }); } fences.push({ x: p.x, y: 1.1, z: p.z, r, sx: w + 5, sy: 2.2, sz: d + 5, c: pickOf(["#e8e2d4", "#d9d2c2", "#efe9dc"]) }); }
  else { const q = rot(0, 0); roofBits.push({ x: q.x, y: h + 1.6, z: q.z, r, sx: w * 0.35, sy: 3.2, sz: d * 0.35, c: "#8b8f95" }); if (h > 40 && rnd() < 0.5) roofBits.push({ x: q.x, y: h + 9, z: q.z, sx: 0.25, sy: 12, sz: 0.25, c: "#b91c1c" }); }
}
for (const [i0, i1] of [[B.to + 40, N - 30], ...PRE(30, 20)]) for (let i = i0; i < i1; i += 7) {
  const id = sections[road.sec[i]].id, [h0, h1] = HEIGHT[id];
  for (const side of [-1, 1]) {
    if (rnd() < 0.3) continue;
    const w = 8 + rnd() * 14, d = 8 + rnd() * 14, off = side * (HW[i] + 9 + d / 2 + rnd() * 25), p = at(i, off, 0);
    if (!clearB(p.x, p.z, Math.hypot(w, d) / 2 + 4)) continue;
    if (adSpots.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < Math.hypot(w, d) / 2 + 9)) continue;
    const style = pickOf(STYLE[id]), tall = style === "home" ? Math.min(h1, 20) : h1, h = Math.round((h0 + rnd() * rnd() * (tall - h0)) / 3.25) * 3.25 || 6.5;
    blds.push({ x: p.x, z: p.z, w, d }); addBuilding(style, p, headingAt(i), w, d, h, pickOf(TINT[style])); dress(style, p, headingAt(i), w, d, h);
  }
}
// a second, taller row further back so the island and VI read as a skyline
for (const [i0, i1] of [[B.to + 20, S.toll.to], ...(S.ikeja ? [[20, S.ikeja.to]] : [])]) for (let i = i0; i < i1; i += 16) for (const side of [-1, 1]) {
  if (rnd() < 0.35) continue;
  const w = 16 + rnd() * 16, d = 16 + rnd() * 16, p = at(i, side * (HW[i] + 70 + rnd() * 150), 0);
  if (!clearB(p.x, p.z, 34) || blds.some((b) => Math.hypot(b.x - p.x, b.z - p.z) < 30)) continue;
  const style = rnd() < 0.55 ? "glass" : "tower", h = Math.round((30 + rnd() * 80) / 3.25) * 3.25;
  blds.push({ x: p.x, z: p.z, w, d }); addBuilding(style, p, headingAt(i) + rnd() * 0.4, w, d, h, pickOf(TINT[style])); dress(style, p, headingAt(i), w, d, h);
}
function flush() {
  for (const k in bacc) {
    const A = bacc[k]; if (!A.idx.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(A.pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(A.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(A.uv, 2)); g.setAttribute("color", new THREE.Float32BufferAttribute(A.col, 3)); g.setIndex(A.idx);
    const m = k === "roof" ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }) : new THREE.MeshStandardMaterial({ map: FAC[k].map, roughnessMap: FAC[k].orm, metalnessMap: FAC[k].orm, roughness: 1, metalness: 1, vertexColors: true });
    scene.add(shade(new THREE.Mesh(g, m)));
  }
}

// ── trees and palms on the land sections ──
const tint = (g, hex) => { const n = g.index ? g.toNonIndexed() : g, c = new THREE.Color(hex), a = new Float32Array(n.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) a.set([c.r, c.g, c.b], i); n.setAttribute("color", new THREE.BufferAttribute(a, 3)); return n; };
const palmGeo = (() => {
  const gs = [tint(new THREE.CylinderGeometry(0.16, 0.26, 7.5, 7).translate(0, 3.75, 0), "#6b5a45")];
  for (let k = 0; k < 9; k++) gs.push(tint(new THREE.ConeGeometry(0.55, 3.8, 4).scale(1, 1, 0.12).rotateZ(-Math.PI / 2 - 0.45).translate(1.7, 7.2, 0).rotateY((k * Math.PI * 2) / 9), k % 2 ? "#3f6b2d" : "#4f7f35"));
  return mergeGeometries(gs);
})();
const treeGeo = mergeGeometries([tint(new THREE.CylinderGeometry(0.2, 0.3, 3.4, 6).translate(0, 1.7, 0), "#5b4a3a"), tint(new THREE.IcosahedronGeometry(2.3, 1).translate(0, 5, 0), "#3d6b33"), tint(new THREE.IcosahedronGeometry(1.7, 1).translate(1.3, 4.1, 0.6), "#4a7a3a"), tint(new THREE.IcosahedronGeometry(1.6, 1).translate(-1.2, 4.3, -0.5), "#356030")]);
const palms = [], trees = [];
for (const [i0, i1] of [[B.to + 16, N - 20], ...PRE(16, 16)]) for (let i = i0; i < i1; i += 9) for (const side of [-1, 1]) {
  if (rnd() < 0.45 || Math.abs(i - road.plaza) < 40 || inSplit(i, side)) continue;
  const p = at(i, side * (HW[i] + 3.6 + rnd() * 1.2), 0.1), s = 0.8 + rnd() * 0.5;
  if (adSpots.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 6)) continue;
  (rnd() < 0.55 ? palms : trees).push({ x: p.x, y: p.y, z: p.z, r: rnd() * 6, sx: s, sy: s, sz: s });
}
const leafy = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
instances(palms, palmGeo, leafy, false, true); instances(trees, treeGeo, leafy, false, true);

// ── landmarks along the real route ──
function spot(i, side, radius) { for (let o = HW[i] + radius + 8; o < 260; o += 6) { const p = at(i, side * o, 0); if (clearB(p.x, p.z, radius + 3) && !blds.some((b) => Math.hypot(b.x - p.x, b.z - p.z) < radius + Math.hypot(b.w, b.d) / 2)) return { p, off: side * o }; } return null; }
function solid(geo, material, p, r, cast = true) { const m = shade(new THREE.Mesh(geo, typeof material === "string" ? mat(material) : material), cast); m.position.copy(p); m.rotation.y = r; scene.add(m); return m; }
const landmarks = [];
{ // Civic Centre, Ozumba Mbadiwe: cream block, leaning dark-blue fins, white roof arch; the blue Civic Towers beside it
  const i = S.vi.from + 300, sp = spot(i, -1, 30), r = headingAt(i);
  if (sp) {
    const { p } = sp, g = new THREE.Group(); g.position.copy(p); g.rotation.y = r; scene.add(g);
    const put = (geo, m, x, y, z, rx = 0, rz = 0) => { const q = shade(new THREE.Mesh(geo, mat(m, { r: 0.7 }))); q.position.set(x, y, z); q.rotation.set(rx, 0, rz); g.add(q); return q; };
    put(box, "#e6d6a8", 0, 9, 0).scale.set(22, 18, 44); put(box, "#2b3a55", 0, 2.2, 0).scale.set(23, 4.4, 45); put(box, "#cfd6dc", 0, 18.6, 0).scale.set(24, 1.2, 46);
    for (let k = -4; k <= 4; k++) put(box, "#1f3a63", 13.2, 9.5, k * 5, 0, -0.26).scale.set(1.1, 21, 1.6);
    const arch = shade(new THREE.Mesh(new THREE.TorusGeometry(21, 0.5, 6, 28, Math.PI), mat("#f4f5f6", { r: 0.4 }))); arch.position.set(0, 12, 0); arch.rotation.y = Math.PI / 2; g.add(arch);
    const arch2 = arch.clone(); arch2.position.x = 6; g.add(arch2);
    blds.push({ x: p.x, z: p.z, w: 30, d: 50 }); landmarks.push("Civic Centre");
    const t = spot(i + 40, -1, 16); if (t) { addBuilding("glass", t.p, r, 20, 20, 71.5, "#9fc4f0"); blds.push({ x: t.p.x, z: t.p.z, w: 20, d: 20 }); landmarks.push("Civic Towers"); }
  }
}
{ // Lagos Oriental Hotel by the toll plaza: cream towers with tiered dark-green roofs
  const i = S.toll.from + 40, sp = spot(i, -1, 30), r = headingAt(i);
  if (sp) {
    const { p } = sp, roof = mat("#3d4f45", { r: 0.6 });
    const tower = (dx, dz, w, d, h) => { const q = new THREE.Vector3(p.x + dx * Math.cos(r) + dz * Math.sin(r), 0, p.z - dx * Math.sin(r) + dz * Math.cos(r)); addBuilding("tower", q, r, w, d, h, "#f0e2c0"); for (let k = 0; k < 2; k++) { const c = solid(new THREE.ConeGeometry((Math.max(w, d) * (0.82 - k * 0.3)), 4.5 - k, 4), roof, q.clone().setY(h + 2.2 + k * 4), r + Math.PI / 4); c.scale.set(1, 1, 1); } };
    tower(0, 0, 24, 20, 61.75); tower(0, 26, 20, 18, 39); tower(0, -24, 18, 16, 29.25);
    blds.push({ x: p.x, z: p.z, w: 30, d: 70 }); landmarks.push("Oriental Hotel");
  }
}
// Green direction signs over the road at each section start
for (const s of sections) {
  const i0 = Math.min(N - 30, s.from + 12), sp0 = inSplit(i0), i = sp0 ? sp0.a + 2 : i0; // not over a side road's mouth
  const t = textTex([NAMES[s.id]], "#166534", "#fff", 768, 128);
  post(i, -HW[i] - 0.6, 7.4); post(i, HW[i] + 0.6, 7.4);
  const beam = new THREE.Mesh(box, mat("#334155")); beam.position.copy(at(i, 0, RY[i] + 7.2)); beam.scale.set(2 * HW[i] + 1.4, 0.35, 0.35); beam.rotation.y = headingAt(i); scene.add(beam);
  panel(i, 0, 6.2, Math.min(2 * HW[i], 16), 2.6, t);
}


// Chevron boards on the outside of sharp bends, so drivers know to brake
const chevTex = { L: textTex(["◀ ◀ ◀"], "#facc15", "#111827", 256, 96), R: textTex(["▶ ▶ ▶"], "#facc15", "#111827", 256, 96) };
let chevrons = 0;
for (const [i0, i1] of [[B.to + 10, N - 6], ...PRE(10, 10)]) for (let i = i0, run = []; i < i1; i++) {
  if (road.rad[i] < 40) { run.push(i); continue; }
  if (run.length > 3) {
    const m = run[run.length >> 1], a2 = Math.max(0, m - 6), b2 = Math.min(N - 1, m + 6);
    const turn = TX[a2] * TZ[b2] - TZ[a2] * TX[b2]; // + = right turn
    const dir = turn > 0 ? "R" : "L", outside = turn > 0 ? -1 : 1;
    for (const k of [-6, 0, 6]) { const j = Math.min(N - 1, m + k); post(j, outside * (HW[j] + 1.6), 1.2); panel(j, outside * (HW[j] + 1.6), 1.6, 2.4, 0.9, chevTex[dir]); }
    chevrons++;
  }
  run = [];
}

// Lekki toll plaza: long flat dark canopy with a blue band, white booths, slim columns, lane lights
{
  const i = road.plaza, r = headingAt(i), W = 2 * HW[i] + 12, steel = mat("#4a4f57", { r: 0.5, m: 0.5 });
  solid(box, mat("#3a3d42", { r: 0.7 }), at(i, 0, 8.4), r).scale.set(W, 2.6, 17);
  solid(box, mat("#f2f3f4", { r: 0.5 }), at(i, 0, 7.0), r).scale.set(W - 1, 0.25, 16);
  for (const dz of [-8.55, 8.55]) { const q = at(i, 0, 7.45); q.x += TX[i] * dz; q.z += TZ[i] * dz; solid(box, mat("#1d5fb8", { r: 0.5 }), q, r, false).scale.set(W + 0.1, 0.8, 0.12); }
  const title = panel(i - 5, 0, 8.5, 24, 1.7, textTex(["LEKKI TOLL PLAZA  ·  ADMIRALTY CIRCLE"], "#3a3d42", "#fff", 1024, 72)); title.position.y = 8.5;
  for (const b of BOOTHS) {
    solid(box, mat("#f6f7f8", { r: 0.5 }), at(i, b, 1.5), r).scale.set(1.7, 3, 5.5);
    solid(box, MATGLASS(), at(i, b, 2.1), r, false).scale.set(1.74, 1, 3.6);
    solid(box, mat("#f2c230", { r: 0.6 }), at(i, b, 0.35), r).scale.set(2.1, 0.7, 9);
    solid(box, steel, at(i, b, 5), 0).scale.set(0.32, 4.2, 0.32);
  }
  const gaps = [-12, -6, 0, 6, 12].filter((g) => Math.abs(g) < HW[i]);
  for (const g of gaps) { const q = at(i, g, 6.5); q.x -= TX[i] * 8.7; q.z -= TZ[i] * 8.7; solid(box, new THREE.MeshStandardMaterial({ color: "#052e16", emissive: "#22c55e", emissiveIntensity: 2.4 }), q, r, false).scale.set(0.9, 0.9, 0.1); }
  for (const s2 of [-1, 1]) solid(box, steel, at(i, s2 * (HW[i] + 4.5), 3.6), r).scale.set(0.9, 7.2, 0.9);
}
function MATGLASS() { return (MATGLASS.m ||= new THREE.MeshPhysicalMaterial({ color: "#0d1b26", roughness: 0.05, metalness: 0.9 })); }
// Lekki Phase 1 gate arch
{
  const i = S.admiralty.from + 10, stone = mat("#b08a4f", { r: 0.8 });
  for (const s2 of [-1, 1]) solid(box, stone, at(i, s2 * (HW[i] + 1.5), 4), headingAt(i)).scale.set(2, 8, 2);
  solid(box, stone, at(i, 0, 8.6), headingAt(i)).scale.set(2 * HW[i] + 6, 1.6, 2);
  panel(i - 1, 0, 8.6, 14, 1.4, textTex(["LEKKI PHASE 1"], "#fef3c7", "#78350f", 768, 80));
}
// Finish line and the finish (glass front, blue sign)
{
  const i = road.finish, cv = document.createElement("canvas"); cv.width = 64; cv.height = 8;
  const g = cv.getContext("2d"); for (let a = 0; a < 16; a++) for (let b = 0; b < 2; b++) { g.fillStyle = (a + b) % 2 ? "#111" : "#fff"; g.fillRect(a * 4, b * 4, 4, 4); }
  const t = new THREE.CanvasTexture(cv); t.magFilter = THREE.NearestFilter;
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(2 * HW[i], 2), new THREE.MeshBasicMaterial({ map: t }));
  fl.position.copy(at(i, 0, 0.06)); fl.rotation.order = "YXZ"; fl.rotation.set(-Math.PI / 2, headingAt(i), 0); scene.add(fl);
  for (const s2 of [-1, 1]) solid(box, "#1d4ed8", at(i, s2 * (HW[i] + 0.8), 3.5), headingAt(i)).scale.set(0.5, 7, 0.5);
  solid(box, "#1d4ed8", at(i, 0, 7.2), headingAt(i)).scale.set(2 * HW[i] + 2.1, 1.3, 0.5);
  panel(i - 1, 0, 7.2, 2 * HW[i], 1.1, textTex(["FINISH"], "#1d4ed8", "#fff", 768, 80));
  // The big finish banner on top of the arch: a picture the admin chooses (Billboards → Finish line banner), else the built-in board.
  const fw = Math.max(2 * HW[i] + 4, 18), fh = fw * 0.375, fy = 8.2 + fh / 2;
  for (const s2 of [-1, 1]) solid(box, "#1d4ed8", at(i, s2 * (fw / 2 - 0.6), 7.8 + fh / 2), headingAt(i)).scale.set(0.45, fh + 1.2, 0.45);
  finishBoard = panel(i - 1, 0, fy, fw, fh, textTex(["LEKKI RUN", "You made it to the finish · well done!"], "#0f172a", "#fff", 1024, 384, "#2563eb"));  const j = N - 6, off = HW[j] + 16;
  addBuilding("glass", at(j, off, 0), headingAt(j), 22, 26, 19.5, "#bcd8ff"); blds.push({ x: at(j, off).x, z: at(j, off).z, w: 22, d: 26 });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(16, 3.2), new THREE.MeshBasicMaterial({ map: textTex(["LEKKI RUN", "Finish"], "#1d4ed8", "#fff", 640, 128), side: THREE.DoubleSide }));
  sign.position.copy(at(j, off - 11.3, 16)); sign.rotation.y = headingAt(j) - Math.PI / 2; scene.add(sign);
  solid(box, concrete, at(N - 1, 0, 1), headingAt(N - 1)).scale.set(2 * HW[N - 1] + 2, 2, 0.6);
}
solid(box, concrete, at(0, 0, RY[0] + 1), headingAt(0)).scale.set(2 * HW[0] + 2, 2, 0.6);
flush();
instances(tanks, new THREE.CylinderGeometry(0.85, 0.85, 1.6, 12), mat("#ffffff", { r: 0.35 }), true, true);
instances(roofBits, box, mat("#ffffff", { r: 0.9 }), true, true); instances(fences, box, mat("#ffffff", { r: 0.95 }), true, true);

// Real-life roadside signs (public ones, not adverts)
const blue = ["#1e3a8a", "#fff"], green = ["#166534", "#fff"], yellow = ["#facc15", "#111827"];
const SIGNS = [
  [B.from + 120, 1, ["THIRD MAINLAND BRIDGE", "Drive carefully · No stopping on the bridge"], blue], [B.from + 700, 1, ["SPEED LIMIT 80", "Speed cameras ahead"], yellow],
  [B.from + 1380, 1, ["Lagos Island  ·  Victoria Island  ·  Lekki", "Keep right for Ring Road"], green], [B.to + 60, 1, ["WELCOME TO LAGOS ISLAND", "Èkó ò ní bàjé o!"], blue],
  [S.vi.from + 40, -1, ["OZUMBA MBADIWE AVENUE", "Victoria Island"], green], [S.toll.from + 12, 1, ["TOLL PLAZA 300 m", "Have your e-tag or cash ready"], yellow],
  [S.admiralty.from + 60, 1, ["ADMIRALTY WAY", "Lekki Phase 1"], green], [S.streets.from + 20, 1, ["SLOW DOWN", "Residential area · 30 km/h"], yellow], [S.island.from + 300, -1, ["LASTMA", "Obey traffic laws · Keep Lagos moving"], yellow],
];
if (S.ikeja) SIGNS.push([40, 1, ["ALLEN AVENUE", "Ikeja"], green], [S.ikeja.from + 420, -1, ["KUDIRAT ABIOLA WAY", "Oregun · Ikosi"], green],
  [S.express.from + 30, 1, ["LAGOS-IBADAN EXPRESSWAY", "Oworonshoki · Third Mainland Bridge"], green], [S.express.from + 900, 1, ["LASTMA", "No overtaking on the shoulder"], yellow],
  [B.from - 250, 1, ["IYANA-OWORO", "Third Mainland Bridge · Lagos Island"], blue]);
for (const [i, side, lines, [bg, fg]] of SIGNS) { const off = side * (HW[i] + (inSplit(i, side) ? SPLIT.gap + SPLIT.sw + SPLIT.wig + 4 : onLand(i) ? 2.2 : 0.9)); post(i, off, 4.2, RY[i], 0.22); panel(i, off, 4.6, 5.4, 2, textTex(lines, bg, fg, 512, 192), side > 0 ? -0.2 : 0.2); }
// BRT-style bus stop shelters on land
for (let i = B.to + 120, k = 0; i < S.streets.from; i += 260, k++) { if (inSplit(i, 1)) continue; const o = HW[i] + 3, r = headingAt(i); solid(box, mat("#1d4ed8", { r: 0.5 }), at(i, o, 2.9), r).scale.set(2.2, 0.15, 9); for (const dz of [-4, 4]) { const q = at(i, o + 0.9, 1.45); q.x += TX[i] * dz; q.z += TZ[i] * dz; solid(box, mat("#5a626c", { m: 0.6, r: 0.5 }), q, r).scale.set(0.14, 2.9, 0.14); } solid(box, MATGLASS(), at(i, o + 0.95, 1.6), r, false).scale.set(0.06, 1.8, 7.6); }

// ── who is racing ──
// Solo practice: you and five computer drivers. In a race room: every player who joined (their cars come from the server).
const LENGTHS = { short: { start: S.vi.from + 20, label: "Short", note: "about 3 min · from Victoria Island", laps: 1 }, medium: { start: B.from + 1100, label: "Medium", note: "about 5 min · from the end of the bridge", laps: 2 }, full: { start: B.from + 10, label: "Full route", note: "about 7 min · from Iyana-Oworo", laps: 3 },
  long: { start: 10, label: "Long", note: "about 11 min · from Ikeja", laps: 4 } };
const LEN_BY_LAPS = { 1: "short", 2: "medium", 3: "full" }; // rooms made in the game: the long race is only for races set up in the admin site
// Load the other road (keeps the page's link, so a race link still works). Returns true if the page is reloading.
function routeFor(len) {
  const long = len === "long"; if (long === road.long) return false;
  const u = new URL(location.href); if (long && QP.get("room")) u.searchParams.set("route", "long"); else u.searchParams.delete("route"); // solo: the saved length decides
  $("lobbyMsg").textContent = long ? "Loading the long route from Ikeja…" : "Loading the route…"; location.replace(u.href); return true;
}
const SOLO_LENS = ["medium", "full"];
let raceLen = LENGTHS[store.get("wg-length")] ? store.get("wg-length") : SOLO ? "medium" : "full";
if (SOLO && !SOLO_LENS.includes(raceLen)) raceLen = "medium";
if (raceLen === "long" && !road.long) raceLen = "full"; // in a room made in the game
let myCar = CARS[store.get("wg-car")] ? store.get("wg-car") : DEFAULT_CAR;
let myName = (store.get("wg-name") || "").slice(0, 18);
const roomCode = (new URLSearchParams(location.search).get("room") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
// Obstacles for solo games: one choice sets the traffic, the hold-ups and the slow-downs on the road together.
const OBSTACLES = {
  low: { label: "Low", note: "light traffic, a few slow-downs", traffic: "low", b: { bug: 4, lazy: 2, negative: 2, roadworks: 1, traffic: 3 } },
  medium: { label: "Medium", note: "a usual Lagos morning", traffic: "normal", b: { bug: 8, lazy: 5, negative: 5, roadworks: 3, traffic: 7 } },
  high: { label: "High", note: "heavy traffic, more slow-downs", traffic: "high", b: { bug: 12, lazy: 8, negative: 8, roadworks: 5, traffic: 7 } },
};
const soloSettings = () => { const o = OBSTACLES[soloOpt.obs]; return { ...DEFAULT_SETTINGS, traffic: o.traffic, blockers: Object.fromEntries(Object.entries(o.b).map(([k, count]) => [k, { count, every: "random" }])) }; };
const RIVAL_ORDER = ["prado", "lexus", "audi", "lambo", "suv", "pickup"].filter((id) => CARS[id]); // a copy of the game may offer fewer cars
const shortName = (id) => CARS[id].label.replace(/'s car$/, "").replace(" and ", " & ");
let traffic = createTraffic(road, { seed: 11 }), course = { picks: [], hazards: [], pads: [], boxes: [], quiz: [] }, settings = DEFAULT_SETTINGS;
let car = newCar(road, 3), carMesh = createCar(myCar), others = new Map(), racing = true, watch = null; // watch = id of the car a spectator follows
scene.add(carMesh);
function place(c, i, lat) { c.i = i; c.lat = lat; c.x = RX[i] - TZ[i] * lat; c.z = RZ[i] + TX[i] * lat; c.h = headingAt(i); c.y = RY[i]; c.v = 0; c.hit = 0; return c; }
function gridSpot(slot, total, s0) { const rows = Math.ceil(total / 3), row = Math.floor(slot / 3), col = slot % 3, i = s0 + (rows - 1 - row) * 4; return [i, (col - 1) * 0.55 * (HW[i] - 2)]; }
function addOther(id, name, carId, col, ai) {
  const mesh = createCar(carId); scene.add(mesh);
  // the name floats above the car at the same size on screen however far away it is, and shows through other cars, so you always see who is where
  const tag = nameTag(name, col); tag.material.depthTest = false; tag.material.sizeAttenuation = false; tag.scale.set(0.3, 0.056, 1); tag.renderOrder = 10; scene.add(tag);
  const o = { id, name, carId, col, mesh, tag, i: 0, x: 0, z: 0, h: 0, y: 0, s: 0, sc: 0, done: 0, buf: [], ai }; others.set(id, o); return o;
}
function clearOthers() { for (const o of others.values()) { scene.remove(o.mesh, o.tag); o.tag.material.map.dispose(); o.tag.material.dispose(); } others.clear(); }
function setMyCar(id) { scene.remove(carMesh); carMesh = createCar(id); scene.add(carMesh); }
// The traffic setting's hold-up count (0..7) picks that many of the route's hold-ups, spread along it (the long route has more).
const jamsFor = (n) => { const J = ALL_JAMS.length; n = Math.max(0, Math.min(7, n | 0)); if (n === 7) return ALL_JAMS; return Array.from({ length: n }, (_, k) => ALL_JAMS[Math.floor(((k + 0.5) * J) / n)]); };
// Builds one race: same seed and settings give the same traffic and the same things on the road for every player.
// Questions for a race: the room's own list (admin races), else the starter questions in an order set by the seed.
const questionsFor = (list, seed, managed) => (list?.length || managed ? list || [] : shuffle([...DEFAULT_QUESTIONS], rng(seed * 13 + 5))); // admin races: only their own questions, never the starter ones
// Computer drivers: at each split, about two in three take the right answer's road.
function rivalRoute(o) {
  const c = o.ai.c, x = course.quiz.find((q) => c.i >= q.i - 60 && c.i <= slotEnd(q.i)); o.ai.slow = false;
  if (!x) { o.ai.drive.route = null; return; }
  const n = x.routes.length, h = ((+o.id.slice(2) + 3) * 7919 + x.i * 31) % 100, k = h < 65 ? x.right : (x.right + 1 + (h % (n - 1))) % n, r = x.routes[k];
  const sd = r === "L" ? -1 : r === "R" ? 1 : 0, wrong = k !== x.right;
  o.ai.drive.route = (i) => (sd ? branchOff(road, x.i, sd, wrong, i) ?? (i <= x.i + SPLIT.mouth ? sd * (HW[i] - 2.6) : null) : 0);
  o.ai.slow = wrong && sd !== 0 && c.i > x.i + SPLIT.mouth + SPLIT.rise - 4 && c.i < slotEnd(x.i) - SPLIT.mouth - SPLIT.fall + 4;
}
function setupRace({ seed = 11, len = raceLen, slot = -1, players = null, set = DEFAULT_SETTINGS, questions = null, managed = false } = {}) {
  settings = set; const s0 = LENGTHS[len].start;
  // The organiser can lower or switch off the game sounds or the music for a race (each player can only go lower).
  sound.setCap((set.sfx ?? 100) / 100); music.race = (set.music ?? 100) / 100; capMusic();
  $("volNote").textContent = set.sfx === 0 ? "The organiser has switched game sounds off for this race: only the music plays." : set.music === 0 ? "The organiser has switched the music off for this race." : set.sfx < 100 || set.music < 100 ? "The organiser has turned the sound down for this race." : "Set game sounds to 0 to hear only the music.";
  // Other cars on the road: off, low / normal / high, or an exact number for this race's part of the route (set by the organiser).
  const tm = set.traffic || "normal", normal = () => createTraffic(road, { seed, from: s0 }).onRace;
  const cars = tm === "off" ? 0 : tm === "exact" ? Math.max(0, Math.min(1000, set.trafficCars | 0)) : tm === "normal" || !TRAFFIC_LEVELS[tm] ? null : Math.round(normal() * TRAFFIC_LEVELS[tm]);
  traffic = createTraffic(road, { seed, from: s0, cars, jams: jamsFor(set.blockers?.traffic?.count ?? 7) });
  if (!net && soloQs) { questions = soloQs; managed = true; } // solo: the chosen topic's questions, or none
  course = buildCourse(road, traffic, { seed, start: s0, settings: set, questions: questionsFor(questions, seed, managed) });
  road.branches = courseBranches(road, course.quiz); drawCourse(); // the side roads open in this race
  clearOthers(); racing = true; watch = null;
  if (players) { // race room
    const total = players.length;
    players.forEach((p) => { if (p.me) return; const o = addOther(p.id, p.name, CARS[p.car] ? p.car : DEFAULT_CAR, p.color); const [i, lat] = gridSpot(p.slot, total, s0); Object.assign(o, { i, x: RX[i] - TZ[i] * lat, z: RZ[i] + TX[i] * lat, h: headingAt(i), y: RY[i] }); });
    racing = slot >= 0; const [i, lat] = gridSpot(Math.max(0, slot), total, s0); place(car, i, lat);
    if (!racing) watch = players.find((p) => !p.me)?.id || null;
  } else { // solo practice against the computer
    // as many computer drivers as the player chose (0 to 10), from a bit slower to a bit quicker; you start at the back
    const n = soloOpt.opp, pool = RIVAL_ORDER.filter((id) => id !== myCar);
    for (let k = 0; k < n; k++) { const id = pool[k % pool.length], t = n > 1 ? k / (n - 1) : 0.5; const o = addOther("ai" + k, shortName(id) + (k >= pool.length ? " 2" : ""), id, CARS[id].color, { c: newCar(road, 0), drive: createRival({ corner: 0.74 + t * 0.14, brake: 0.55 + t * 0.12, top: 0.9 + t * 0.06 }) }); const [i, lat] = gridSpot(k, n + 1, s0); place(o.ai.c, i, lat); }
    const [i, lat] = gridSpot(n, n + 1, s0); place(car, i, lat);
  }
  resetPlay();
}

// ── traffic drawn in batches: real models, one or two draw calls per kind of vehicle ──
const POOL = 70, tKinds = KINDS.map(() => null), tNear = [];
KINDS.forEach(([kind], k) => kitParts(kind).then(({ parts }) => { tKinds[k] = parts.map((p) => { const m = new THREE.InstancedMesh(p.geometry, p.material, POOL); m.setColorAt(0, tmpC.set("#fff")); m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true; m.count = 0; m.userData.tint = p.tint; scene.add(m); return m; }); }).catch(() => {}));
const lerp = (a, b, f) => a + (b - a) * f;
const FULL_CARS = 6, TRI_BUDGET = { high: 420000, medium: 280000, low: 150000 }, K_SUV = KINDS.findIndex((k) => k[0] === "suv"), K_CAR = KINDS.findIndex((k) => k[0] === "car1");
function drawTraffic(t, ci, light = []) {
  const n = traffic.around(t, ci - 35, ci + 300, tNear), cnt = KINDS.map(() => 0);
  for (let k = 0; k < n; k++) {
    const o = tNear[k], v = o.v, ms = tKinds[v.kind]; if (!ms || cnt[v.kind] >= POOL) continue;
    const i0 = Math.min(N - 2, Math.floor(o.i)), f = o.i - i0, i1 = i0 + 1;
    dummy.position.set(lerp(RX[i0] - TZ[i0] * o.lat, RX[i1] - TZ[i1] * o.lat, f), lerp(roadY(i0), roadY(i1), f), lerp(RZ[i0] + TX[i0] * o.lat, RZ[i1] + TX[i1] * o.lat, f));
    dummy.rotation.set(0, headingAt(i0), 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
    for (const m of ms) { m.setMatrixAt(cnt[v.kind], dummy.matrix); m.setColorAt(cnt[v.kind], tmpC.set(m.userData.tint ? v.col : "#ffffff")); }
    cnt[v.kind]++;
  }
  for (const o of light) { // players beyond the nearest few
    const kind = ["suv", "pickup"].includes(CARS[o.carId]?.body) ? K_SUV : K_CAR, ms = tKinds[kind]; if (!ms || cnt[kind] >= POOL) continue;
    dummy.position.set(o.x, o.y, o.z); dummy.rotation.set(0, o.h, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
    let paint = CARS[o.carId]?.color || o.col; if (tmpC.set(paint).getHSL({}).l < 0.12) paint = "#4a505a"; // near-black reads as an unfinished car at a distance // the car's own colour (red Camry, grey Camry…), not the name-tag colour
    for (const m of ms) { m.setMatrixAt(cnt[kind], dummy.matrix); m.setColorAt(cnt[kind], tmpC.set(m.userData.tint ? paint : "#ffffff")); } cnt[kind]++;
  }
  tKinds.forEach((ms, k) => ms?.forEach((m) => { m.count = cnt[k]; m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }));
}

// ── people: on the pavements and at the roadside, never on the road. The nearest few are animated models. ──
const CLOTHES = ["#e11d48", "#f59e0b", "#16a34a", "#2563eb", "#7c3aed", "#f8fafc", "#0f766e", "#ea580c", "#facc15", "#111827", "#db2777"], SKIN = ["#8a5a3c", "#9c6b4a", "#73492f", "#a87a55"];
const people = [];
for (const [i0, i1] of [[B.to + 10, N - 12], ...PRE(10, 10)]) for (let i = i0; i < i1; i += 6) for (const side of [-1, 1]) if (rnd() < 0.24 && Math.abs(i - road.plaza) > 25) people.push({ i, off: side * (HW[i] + 1.4 + rnd() * 2.6), dir: rnd() < 0.5 ? 1 : -1, sp: 0.8 + rnd() * 0.7, c: pickOf(CLOTHES), s: pickOf(SKIN), ph: rnd() * 6 });
for (const [a, b] of ALL_JAMS) for (let i = a + 4; i < b; i += 5) if (rnd() < 0.55 && Math.abs(i - road.plaza) > 25) people.push({ i, off: onLand(i) ? (rnd() < 0.5 ? 1 : -1) * (HW[i] + 0.9 + rnd() * 0.7) : -HW[i] - 0.5, dir: rnd() < 0.5 ? 1 : -1, sp: 0.3, c: pickOf(CLOTHES), s: pickOf(SKIN), ph: rnd() * 6, hawk: pickOf(["#f8fafc", "#fde047", "#fb923c", "#86efac", "#93c5fd"]) });
people.sort((a, b) => a.i - b.i);
const PMAX = 110, soft = (c, vc) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, vertexColors: !!vc });
const cyl = (r, h, x, y, z = 0) => new THREE.CylinderGeometry(r, r * 0.9, h, 7).translate(x, y, z);
const shirtGeo = mergeGeometries([new THREE.CapsuleGeometry(0.17, 0.3, 3, 8).scale(1.1, 1, 0.72).translate(0, 1.13, 0), cyl(0.065, 0.24, -0.23, 1.27), cyl(0.065, 0.24, 0.23, 1.27), new THREE.CylinderGeometry(0.19, 0.17, 0.2, 8).scale(1, 1, 0.75).translate(0, 0.86, 0)].map((g) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute("uv"); return n; }));
const skinGeo = mergeGeometries([tint(new THREE.SphereGeometry(0.115, 10, 8).scale(1, 1.15, 1).translate(0, 1.6, 0), "#ffffff"), tint(new THREE.SphereGeometry(0.122, 10, 6, 0, 7, 0, 1.5).translate(0, 1.625, 0.012), "#1a1410"), tint(cyl(0.05, 0.1, 0, 1.46), "#ffffff"),
  tint(cyl(0.045, 0.34, -0.235, 0.99), "#ffffff"), tint(cyl(0.045, 0.34, 0.235, 0.99), "#ffffff"), tint(cyl(0.075, 0.78, -0.095, 0.4), "#232a3a"), tint(cyl(0.075, 0.78, 0.095, 0.4), "#232a3a"),
  tint(new THREE.BoxGeometry(0.1, 0.06, 0.24).translate(-0.095, 0.03, -0.04), "#151515"), tint(new THREE.BoxGeometry(0.1, 0.06, 0.24).translate(0.095, 0.03, -0.04), "#151515")].map((g) => { g.deleteAttribute("uv"); return g; }));
const pBody = new THREE.InstancedMesh(shirtGeo, soft("#fff"), PMAX), pHead = new THREE.InstancedMesh(skinGeo, soft("#fff", true), PMAX), pTray = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42, 0.1, 0.3).translate(0, 1.8, 0), soft("#fff"), PMAX);
for (const m of [pBody, pHead, pTray]) { m.setColorAt(0, tmpC.set("#fff")); m.frustumCulled = false; m.castShadow = m !== pTray; m.count = 0; scene.add(m); }
const actors = []; // animated people, moved to whoever is nearest the camera
for (const kind of ["man", "woman2", "man", "woman", "man", "woman2", "woman", "man"]) person(kind).then((a) => { a.object.visible = false; a.play("walk(ing)?"); a.mixer.timeScale = 0.9 + Math.random() * 0.3; scene.add(a.object); actors.push(a); }).catch(() => {});
function drawPeople(dt, ci) {
  let n = 0, nt = 0, na = 0;
  for (const p of people) {
    if (!p.hawk) p.i += (p.dir * p.sp * dt) / 2; else { p.ph += dt; p.i += (Math.sin(p.ph * 0.4) * p.sp * dt) / 2; }
    if (p.i < ci - 30 || p.i > ci + 330 || n >= PMAX || inSplit(p.i, p.off)) continue; // nobody stands where a side road runs
    const i = Math.max(0, Math.min(N - 1, Math.round(p.i))), x = RX[i] - TZ[i] * p.off, z = RZ[i] + TX[i] * p.off, y = onLand(i) ? 0.16 : RY[i], r = headingAt(i) + (p.dir < 0 ? Math.PI : 0);
    if (!p.hawk && na < actors.length && p.i > ci - 6 && p.i < ci + 90) { const a = actors[na++]; a.object.visible = true; a.object.position.set(x, y, z); a.object.rotation.y = r + Math.PI; a.mixer.update(dt); continue; }
    dummy.position.set(x, y + Math.abs(Math.sin(p.ph + p.i * 3)) * 0.05, z); dummy.rotation.set(0, r, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
    pBody.setMatrixAt(n, dummy.matrix); pBody.setColorAt(n, tmpC.set(p.c)); pHead.setMatrixAt(n, dummy.matrix); pHead.setColorAt(n++, tmpC.set(p.s));
    if (p.hawk && nt < PMAX) { pTray.setMatrixAt(nt, dummy.matrix); pTray.setColorAt(nt++, tmpC.set(p.hawk)); }
  }
  for (let k = na; k < actors.length; k++) actors[k].object.visible = false;
  pBody.count = pHead.count = n; pTray.count = nt;
  for (const m of [pBody, pHead, pTray]) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
}

// ── things on the road: slow-downs, boost pads, item boxes, colleagues to pick up ──
const courseGroup = new THREE.Group(); scene.add(courseGroup);
const emoji = (ch, bg) => canvasTex(128, 128, (g) => { g.fillStyle = bg; g.beginPath(); g.arc(64, 64, 60, 0, 7); g.fill(); g.lineWidth = 6; g.strokeStyle = "#fff"; g.stroke(); g.font = "72px system-ui, 'Apple Color Emoji', 'Segoe UI Emoji'"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(ch, 64, 70); }, { repeat: false });
const hazTex = Object.fromEntries(Object.entries(HAZARDS).map(([k, h]) => [k, new THREE.SpriteMaterial({ map: emoji(h.icon, "#7f1d1d"), depthWrite: false })]));
// A big red label over each slow-down, readable from far away: "POTHOLE", "ROADWORKS", ...
const hazLabel = Object.fromEntries(Object.entries(HAZARDS).map(([k, h]) => {
  const t = h.label.toUpperCase(), m = document.createElement("canvas").getContext("2d"); m.font = "900 150px system-ui, sans-serif";
  const cw = Math.ceil(m.measureText(t).width + 120), tex = canvasTex(cw, 200, (g) => {
    g.fillStyle = "#b91c1c"; g.beginPath(); g.roundRect(6, 6, cw - 12, 188, 40); g.fill(); g.lineWidth = 12; g.strokeStyle = "#fff"; g.stroke();
    g.font = "900 150px system-ui, sans-serif"; g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(t, cw / 2, 108);
  }, { repeat: false });
  return [k, { mat: new THREE.SpriteMaterial({ map: tex, depthWrite: false, fog: false }), w: (3.6 * cw) / 200 }];
}));
const hazPoleGeo = new THREE.CylinderGeometry(0.14, 0.14, 7, 8).translate(0, 3.5, 0);
const itemTex = Object.fromEntries(Object.entries(ITEMS).map(([k, h]) => [k, emoji(h.icon, "#1e3a8a")]));
const padMat = new THREE.MeshStandardMaterial({ map: canvasTex(128, 256, (g) => { g.fillStyle = "#0e7490"; g.fillRect(0, 0, 128, 256); g.strokeStyle = "#a5f3fc"; g.lineWidth = 14; for (let y = 40; y < 256; y += 70) { g.beginPath(); g.moveTo(14, y + 40); g.lineTo(64, y); g.lineTo(114, y + 40); g.stroke(); } }, { repeat: false }), emissive: "#22d3ee", emissiveIntensity: 0.9, roughness: 0.4 });
padMat.emissiveMap = padMat.map;
const boxMat = new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, (g) => { g.fillStyle = "#f59e0b"; g.fillRect(0, 0, 128, 128); g.strokeStyle = "#fff7ed"; g.lineWidth = 8; g.strokeRect(6, 6, 116, 116); g.fillStyle = "#fff"; g.font = "900 90px system-ui"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("?", 64, 70); }, { repeat: false }), emissive: "#f59e0b", emissiveIntensity: 0.5, roughness: 0.3 });
const bayMat = new THREE.MeshStandardMaterial({ color: "#22c55e", emissive: "#16a34a", emissiveIntensity: 0.5, roughness: 0.7, transparent: true, opacity: 0.6, side: THREE.DoubleSide });
const beamMat = new THREE.MeshBasicMaterial({ color: "#4ade80", transparent: true, opacity: 0.42, depthWrite: false, fog: false });
const baseGeo = new THREE.CylinderGeometry(1.1, 1.3, 0.25, 16), cubeGeo = new THREE.BoxGeometry(1.5, 1.5, 1.5), padGeo = new THREE.PlaneGeometry(3, 6).rotateX(-Math.PI / 2), beamGeo = new THREE.CylinderGeometry(1.1, 1.1, 60, 12).translate(0, 30, 0);
// Question gates: one painted lane per answer, an overhead sign over each lane, and the question on a sign before it.
const qLaneMat = QCOL.map((c) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.25, roughness: 0.7, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide }));
const qLetterMat = QCOL.map((c, k) => new THREE.MeshBasicMaterial({ map: canvasTex(128, 128, (g) => { g.fillStyle = "#fff"; g.font = "900 110px system-ui"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("ABCD"[k], 64, 70); }, { repeat: false }), transparent: true, depthWrite: false }));
const steelMat = mat("#475569", { r: 0.5 }), letterGeo = new THREE.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2);
function signTex(head, text, bg, w, h) { // head = big letter or title on the left/top, text wrapped to fit
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const g = cv.getContext("2d");
  g.fillStyle = bg; g.fillRect(0, 0, w, h); g.strokeStyle = "#fff"; g.lineWidth = 8; g.strokeRect(6, 6, w - 12, h - 12); g.fillStyle = "#fff"; g.textBaseline = "middle";
  const big = head.length <= 3; let x0 = 24;
  if (big) { g.font = "900 110px system-ui"; const hw2 = g.measureText(head).width; g.textAlign = "center"; g.fillText(head, 28 + hw2 / 2, h / 2 + 6); x0 = 56 + hw2; } else { g.font = "800 34px system-ui"; g.textAlign = "left"; g.fillText(head, 24, 36); }
  const top = big ? 0 : 56, words = String(text).split(/\s+/); g.textAlign = "left";
  for (let size = 64; size >= 18; size -= 4) {
    g.font = `800 ${size}px system-ui`; const lines = [""]; for (const wd of words) { const t = lines[lines.length - 1] ? lines[lines.length - 1] + " " + wd : wd; if (g.measureText(t).width > w - x0 - 24 && lines[lines.length - 1]) lines.push(wd); else lines[lines.length - 1] = t; }
    const lh = size * 1.15; if (lines.length * lh > h - top - 24 && size > 18) continue;
    lines.forEach((t, k) => g.fillText(t, x0, top + (h - top) / 2 + (k - (lines.length - 1) / 2) * lh)); break;
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function gantry(g, i, y, w, h, tex) { // a sign bridge over the road: two towers, a deck with railings, the sign on its face
  const hw = Math.max(HW[i] + 1.2, w / 2 + 0.6), base = roadY(i), top = y + h / 2 + 0.9; // wide signs hang past the road edge
  for (const sd of [-1, 1]) { const p = new THREE.Mesh(box, steelMat); p.scale.set(1.1, top, 1.1); p.position.copy(at(i, sd * hw, base + top / 2)); p.rotation.y = headingAt(i); p.castShadow = true; g.add(p); }
  const deck = new THREE.Mesh(box, steelMat); deck.scale.set(2 * hw + 1.1, 0.9, 2.2); deck.position.copy(at(i, 0, base + top - 0.45)); deck.rotation.y = headingAt(i); deck.castShadow = true; g.add(deck);
  const rail = new THREE.Mesh(box, mat("#cbd5e1")); rail.scale.set(2 * hw + 1.1, 0.12, 2.2); rail.position.copy(at(i, 0, base + top + 1)); rail.rotation.y = headingAt(i); g.add(rail);
  if (tex) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })); m.position.copy(at(i, 0, base + y)); m.rotation.y = headingAt(i); m.translateZ(1.15); m.userData.own = m.userData.tex = true; g.add(m); }
}
// Where a road splits for a question: the side roads (per race), their edges, and signs from far before the turn.
function sideBarrier(g, land, a, b, off) { // kerb on land, a concrete wall with its top on the bridge
  if (b <= a) return; const own = (m) => { m.userData.own = true; g.add(m); };
  if (land) own(kerb(a, b, off)); else { const [w2, c2] = parapet(a, b, off); own(w2); own(c2); }
}
function fillSplit(g, q, side) { // a side not used this race: close the gap like the rest of the road
  const land = q.a > B.to, own = (m) => { m.userData.own = true; g.add(m); };
  sideBarrier(g, land, q.from, q.to, (i) => side * (HW[i] + (land ? 0.3 : 0.4)));
  if (land) own(pavement(side, q.from, q.to)); else own(wall(q.from, q.to, (i) => HW[i] + 0.6, -0.9, concrete, 2));
}
function drawSplit(x, k, total) {
  const g = new THREE.Group(); g.userData.gate = true; courseGroup.add(g); x.mesh = g;
  const q = SPAN.find((p) => p.a === x.i), land = x.i > B.to, own = (m) => { m.userData.own = true; g.add(m); return m; }, n = x.routes.length;
  for (const sd of q.sides) {
    const b = road.branches.find((r) => r.a === x.i && r.side === sd); if (!b) { fillSplit(g, q, sd); continue; }
    const O = (i) => b.off[Math.max(0, Math.min(b.off.length - 1, i - b.from))], y = land ? roadY : (i) => RY[i], ri = x.routes.indexOf(sd < 0 ? "L" : "R");
    own(ribbon(b.from, b.to, (i) => O(i) - b.sw, (i) => O(i) + b.sw, y, asphalt));
    own(ribbon(b.from, b.to, (i) => O(i) + sd * (b.sw - 0.6), (i) => O(i) + sd * (b.sw - 0.4), (i) => y(i) + 0.02, paint));
    // where the side road has pulled away from the main road: an edge on both roads; before that, one open road
    const sep = (i) => sd * O(i) - b.sw > HW[i] + 0.6; let p0 = -1, p1 = -1; for (let i = b.from; i <= b.to; i++) if (sep(i)) { if (p0 < 0) p0 = i; p1 = i; }
    sideBarrier(g, land, b.from, b.to, (i) => O(i) + sd * (b.sw + 0.3));
    if (p0 > 0) { sideBarrier(g, land, p0, p1, (i) => O(i) - sd * (b.sw + 0.3)); sideBarrier(g, land, p0, p1, (i) => sd * (HW[i] + 0.3)); }
    sideBarrier(g, land, q.from, b.from, (i) => sd * (HW[i] + 0.3)); sideBarrier(g, land, b.to, q.to, (i) => sd * (HW[i] + 0.3));
    if (!land) { // a deck over the lagoon, on piers
      own(ribbon(b.from, b.to, (i) => O(i) - b.sw - 0.6, (i) => O(i) + b.sw + 0.6, (i) => RY[i] - 0.9, concrete, 2));
      for (let i = b.from + 6; i < b.to - 4; i += 12) { const c = at(i, O(i), (RY[i] - 1.5) / 2 - 0.3), m = own(new THREE.Mesh(box, concrete)); m.position.copy(c); m.rotation.y = headingAt(i); m.scale.set(2 * b.sw, RY[i] - 0.3, 1.4); }
    }
  }
  // Each answer's colour: its own share of the road from 60 m before the split, then the full width of its own road
  // (the straight answer: all of the main road once the side roads have gone), all ending together a little after
  // the place your answer counts (QUIZ.decide), so nothing is still coloured once the game has read your road.
  const from = x.i - 30, end = x.i + QUIZ.decide + 25, edge = (j, f) => -HW[j] + (f * 2 * HW[j]) / n, mix = (a, c, t) => a + (c - a) * t;
  for (let r = 0; r < n; r++) {
    const sd = x.routes[r] === "L" ? -1 : x.routes[r] === "R" ? 1 : 0, b = sd ? road.branches.find((q) => q.a === x.i && q.side === sd) : null;
    let lo, hi;
    if (b) { // into the side road: widen from the lane to the side road as it pulls away, done by the time the roads have parted
      const O = (j) => b.off[Math.max(0, Math.min(b.off.length - 1, j - b.from))];
      let part = end; for (let j = b.from; j <= end; j++) if (sd * O(j) - b.sw > HW[j] + 0.6) { part = j; break; }
      const t = (j) => (j <= x.i ? 0 : Math.min(1, (j - x.i) / Math.max(1, part - x.i)));
      lo = (j) => mix(edge(j, r) + 0.22, O(j) - b.sw + 0.4, t(j)); hi = (j) => mix(edge(j, r + 1) - 0.22, O(j) + b.sw - 0.4, t(j));
    } else { // straight on: its lane, then the whole main road once the side roads have left it
      const t = (j) => { const k = spread(x.i, j); return j <= x.i + SPLIT.mouth ? 0 : k < 0 ? 1 : Math.max(0, Math.min(1, (k - 0.3) / 0.2)); }; // widens only once the side roads have parted, so colours never overlap
      lo = (j) => mix(edge(j, r) + 0.22, -HW[j] + 0.6, t(j)); hi = (j) => mix(edge(j, r + 1) - 0.22, HW[j] - 0.6, t(j));
    }
    own(ribbon(from, end, lo, hi, (j) => roadY(j) + 0.035, qLaneMat[r], 1, 8));
    const L = new THREE.Mesh(letterGeo, qLetterMat[r]), c = x.i - 16; L.position.copy(at(c, (edge(c, r) + edge(c, r + 1)) / 2, roadY(c) + 0.06)); L.rotation.y = headingAt(c); g.add(L);
  }
  // One banner over the road where it splits: the question across the top, and over each lane its answer with the way to go.
  // (The question already shows on screen from 250 m away; once you pass under this you are choosing your road.)
  const i = x.i - 4, w = (2 * HW[i]) / n - 0.4, qw = 2 * HW[i] - 0.4;
  gantry(g, i, 9.9, qw, 3.6, qStripTex(x, k, total, qw, 3.6));
  for (let r = 0; r < n; r++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, 3.6), new THREE.MeshBasicMaterial({ map: signTex(ROUTE_ARROW[x.routes[r]] + " " + "ABC"[r], x.answers[r], QCOL[r], 640, Math.round((640 * 3.6) / w)), side: THREE.DoubleSide }));
    m.position.copy(at(i, (edge(i, r) + edge(i, r + 1)) / 2, roadY(i) + 6)); m.rotation.y = headingAt(i); m.translateZ(1.15); m.userData.own = m.userData.tex = true; g.add(m);
  }
}
// The top strip of the question banner: "QUESTION 2 OF 7 · TEAMWORK" and the question, as big as fits.
function qStripTex(x, k, total, w, h) {
  const W = 1280, H = Math.round((W * h) / w), cv = document.createElement("canvas"); cv.width = W; cv.height = H; const g = cv.getContext("2d");
  g.fillStyle = "#0f172a"; g.fillRect(0, 0, W, H); g.strokeStyle = "#facc15"; g.lineWidth = 10; g.strokeRect(6, 6, W - 12, H - 12);
  g.fillStyle = "#facc15"; g.font = "800 34px system-ui"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(`QUESTION ${k + 1} OF ${total} · ${(CAT_NAMES[x.cat] || "").toUpperCase()}`, W / 2, 38);
  const words = String(x.q).split(/\s+/), top = 66, avail = H - top - 16; g.fillStyle = "#fff";
  for (let size = 96; size >= 22; size -= 4) {
    g.font = `800 ${size}px system-ui`; const lines = [""]; for (const wd of words) { const t = lines[lines.length - 1] ? lines[lines.length - 1] + " " + wd : wd; if (g.measureText(t).width > W - 60 && lines[lines.length - 1]) lines.push(wd); else lines[lines.length - 1] = t; }
    if (lines.length * size * 1.1 > avail && size > 22) continue;
    lines.forEach((t, n) => g.fillText(t, W / 2, top + avail / 2 + (n - (lines.length - 1) / 2) * size * 1.1)); break;
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function drawCourse() {
  for (const c of [...courseGroup.children]) {
    courseGroup.remove(c); if (c.userData.own) c.geometry?.dispose();
    c.traverse((o) => { if (o.isSkinnedMesh) o.skeleton?.dispose(); if (o.isSprite && o.userData.ownTex) { o.material.map?.dispose(); o.material.dispose(); } }); // people waiting for a lift and their name tags are made per race
    if (c.userData.gate) c.traverse((o) => { if (!o.isMesh) return; if (o.userData.own) o.geometry.dispose(); if (o.userData.tex) { o.material.map.dispose(); o.material.dispose(); } });
  }
  course.quiz.forEach((x, k) => drawSplit(x, k, course.quiz.length));
  const fill = new THREE.Group(); fill.userData.gate = true; courseGroup.add(fill); // split places with no question this race: closed
  for (const q of SPAN) if (!course.quiz.some((x) => x.i === q.a)) for (const sd of q.sides) fillSplit(fill, q, sd);
  for (const h of course.hazards) {
    const g = new THREE.Group(), base = new THREE.Mesh(baseGeo, mat("#7f1d1d", { r: 0.6 })), sp = new THREE.Sprite(hazTex[h.type]), tag = new THREE.Sprite(hazLabel[h.type].mat), pole = new THREE.Mesh(hazPoleGeo, mat("#e5e7eb"));
    base.position.y = 0.12; base.scale.set(1.6, 1, 1.6); sp.scale.set(5.2, 5.2, 1); sp.position.y = 3.4; tag.scale.set(hazLabel[h.type].w, 3.6, 1); tag.position.y = 8.2; tag.renderOrder = 5; g.add(base, pole, sp, tag);
    g.position.copy(at(h.i, h.lat, roadY(h.i))); courseGroup.add(g); h.mesh = g;
  }
  for (const p of course.pads) { const m = new THREE.Mesh(padGeo, padMat); m.position.copy(at(p.i, p.lat, roadY(p.i) + 0.04)); m.rotation.y = headingAt(p.i); courseGroup.add(m); }
  for (const b of course.boxes) { const m = new THREE.Mesh(cubeGeo, boxMat); m.position.copy(at(b.i, b.lat, roadY(b.i) + 1.5)); m.castShadow = true; courseGroup.add(m); b.mesh = m; }
  for (const p of course.picks) {
    const lane = ribbon(p.i - PICK_LEN, p.i + 2, (k) => HW[k] - 3.8, (k) => HW[k] - 0.7, (k) => roadY(k) + 0.03, bayMat); lane.userData.own = true; courseGroup.add(lane);
    const g = new THREE.Group(), off = HW[p.i] + (onLand(p.i) ? 1.2 : -0.3); g.position.copy(at(p.i, off, onLand(p.i) ? 0.16 : RY[p.i])); g.rotation.y = headingAt(p.i) - Math.PI / 2;
    g.add(new THREE.Mesh(beamGeo, beamMat)); const tag = nameTag(`Pick up ${p.name}`, "#22c55e"); tag.userData.ownTex = true; tag.scale.set(16, 3, 1); tag.position.y = 8; g.add(tag);
    const stand = new THREE.Group(); stand.add(new THREE.Mesh(shirtGeo, soft("#1d4ed8")), new THREE.Mesh(skinGeo, soft("#8a5a3c", true))); g.add(stand);
    person("woman").then((a) => { if (!g.parent) return; g.remove(stand); a.play("wave"); a.object.rotation.y = Math.PI; g.add(a.object); p.actor = a; }).catch(() => {});
    courseGroup.add(g); p.mesh = g; p.lane = lane;
  }
}

// ── minimap ──
const mini = $("mini"), mg = mini.getContext("2d");
let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
for (let i = 0; i < N; i++) { minX = Math.min(minX, RX[i]); maxX = Math.max(maxX, RX[i]); minZ = Math.min(minZ, RZ[i]); maxZ = Math.max(maxZ, RZ[i]); }
const msc = (mini.width - 30) / Math.max(maxX - minX, maxZ - minZ);
const mp = (i) => { i = Math.max(0, Math.min(N - 1, Math.round(i))); return [15 + (RX[i] - minX) * msc + ((mini.width - 30) - (maxX - minX) * msc) / 2, 15 + (RZ[i] - minZ) * msc + ((mini.height - 30) - (maxZ - minZ) * msc) / 2]; };
function drawMini() {
  mg.clearRect(0, 0, mini.width, mini.height);
  mg.lineWidth = 6; mg.lineCap = "round";
  for (const s of sections) { mg.strokeStyle = SEC_COL[s.id]; mg.beginPath(); for (let i = s.from; i <= Math.min(N - 1, s.to + 1); i += 4) { const [a, b] = mp(i); i === s.from ? mg.moveTo(a, b) : mg.lineTo(a, b); } mg.stroke(); }
  mg.strokeStyle = "rgba(220,38,38,.9)"; mg.lineWidth = 3; for (const [a, b] of traffic.jams) { mg.beginPath(); for (let i = a; i <= b; i += 4) { const [x, y] = mp(i); i === a ? mg.moveTo(x, y) : mg.lineTo(x, y); } mg.stroke(); }
  for (const p of course.picks) if (!p.used) { const [a, b] = mp(p.i); mg.fillStyle = "#22c55e"; mg.fillRect(a - 4, b - 4, 8, 8); }
  for (const o of others.values()) { const [a, b] = mp(o.i); mg.fillStyle = o.col; mg.strokeStyle = o.id === watch ? "#f59e0b" : "#0f172a"; mg.lineWidth = o.id === watch ? 4 : 2; mg.beginPath(); mg.arc(a, b, 6, 0, 7); mg.fill(); mg.stroke(); }
  if (racing) { const [a, b] = mp(car.i); mg.fillStyle = "#fff"; mg.strokeStyle = "#0f172a"; mg.lineWidth = 4; mg.beginPath(); mg.arc(a, b, 9, 0, 7); mg.fill(); mg.stroke(); }
  const [ea, eb] = mp(N - 1); mg.fillStyle = "#0f172a"; mg.font = "bold 22px system-ui"; mg.fillText("🏁", ea - 10, eb - 6);
}

// ── input ──
const keys = { up: false, down: false, left: false, right: false };
const KEYMAP = { ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down", ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right" };
addEventListener("keydown", (e) => {
  if (e.target.matches?.("input, textarea")) return;
  if (KEYMAP[e.code]) { keys[KEYMAP[e.code]] = true; e.preventDefault(); }
  if (e.code === "KeyC") camMode = (camMode + 1) % 3;
  if (e.code === "KeyM") toggleMap();
  if (e.code === "KeyH") toggleFocus();
  if (e.code === "Escape" && document.body.classList.contains("focus")) toggleFocus(false);
  if (e.code === "KeyR" && state !== "menu" && !net) startSolo();
  if (e.code === "Space" && state === "race") { e.preventDefault(); cycleItem(); }
  if (e.code === "Enter" && state === "race") { e.preventDefault(); useItem(); }
  if (e.code === "BracketRight" || e.code === "BracketLeft") cycleWatch(e.code === "BracketRight" ? 1 : -1);
  if (e.code === "KeyN") toggleSound();
  if (e.code === "KeyB") toggleMusic();
  if (e.code === "KeyQ") pipe.nextTier();
  if (e.code === "KeyP" || (e.code === "Escape" && isPaused())) setPaused(e.code === "Escape" ? false : !isPaused());
});
addEventListener("contextmenu", (e) => { if (e.target.closest?.("#touch, canvas")) e.preventDefault(); });
addEventListener("keyup", (e) => { if (KEYMAP[e.code]) keys[KEYMAP[e.code]] = false; });
for (const b of document.querySelectorAll("#touch button")) {
  const k = b.dataset.k;
  b.addEventListener("pointerdown", (e) => { e.preventDefault(); keys[k] = true; b.classList.add("on"); try { b.setPointerCapture(e.pointerId); } catch {} });
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(ev, () => { keys[k] = false; b.classList.remove("on"); });
  // a held finger is a normal press: no long-press menu, no text selection, no scrolling or zooming
  for (const ev of ["touchstart", "touchmove", "touchend", "contextmenu", "selectstart"]) b.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
}
function toggleMap(force) {
  const closed = force ?? !$("mapWrap").classList.contains("closed");
  $("mapWrap").classList.toggle("closed", closed);
  $("mapBtn").textContent = closed ? "🗺" : "Hide map (M)"; $("mapBtn").setAttribute("aria-expanded", String(!closed)); $("mapBtn").setAttribute("aria-label", closed ? "Show map (M)" : "Hide map (M)");
  store.set("lofi-map2", closed ? "closed" : "open");
}
function toggleFocus(force) {
  const on = force ?? !document.body.classList.contains("focus");
  document.body.classList.toggle("focus", on); $("exitFocus").hidden = !on;
}
$("mapBtn").onclick = () => toggleMap();
$("focusBtn").onclick = () => toggleFocus(true);
$("exitFocus").onclick = () => toggleFocus(false);
toggleMap(store.get("lofi-map2") !== "open"); // the map starts hidden: a small button at the bottom right
// Settings (full screen, sound, music, volume, quality) live behind the gear
function toggleGear(force) { const open = force ?? $("keys").hidden; $("keys").hidden = !open; $("gearBtn").setAttribute("aria-expanded", String(open)); }
$("gearBtn").onclick = () => toggleGear();
addEventListener("pointerdown", (e) => { if (!$("keys").hidden && !e.target.closest("#keys, #gearBtn")) toggleGear(false); });
// The standings: the top 5, More for the top 10. Phones show the first 3 letters of each name.
let standMore = false;
$("standMore").onclick = () => { standMore = !standMore; standT = 0; };
const short3 = (n) => (String(n).replace(/[^\p{L}\p{N}]/gu, "").slice(0, 3) || "?").toUpperCase();
// ── pause: solo races, and races from a game link (one player pauses for everyone; only they carry on). Never in admin races.
let pausedSolo = false;
const isPaused = () => (net ? !!room?.pausedBy && room.phase === "racing" : pausedSolo);
const canPause = () => (net ? !!room && !room.managed && room.phase === "racing" && myId in (room.grid || {}) && racing : state === "count" || state === "race");
function setPaused(on) {
  if (net) { if (on && room?.pausedBy) return; net.send({ t: "pause", on }); return; }
  if (on && !canPause()) return; pausedSolo = on; if (on) { sound.idle(); for (const k in keys) keys[k] = false; } drawPause();
}
function drawPause() {
  $("pauseBtn").hidden = !(canPause() || isPaused()); const p = isPaused();
  $("pauseBtn").textContent = p ? "▶" : "⏸"; $("pauseBtn").setAttribute("aria-label", p ? "Carry on (P)" : "Pause (P)");
  $("paused").hidden = !p; if (!p) return;
  const mine = !net || room.pausedBy === myId;
  $("pausedText").textContent = mine ? "Paused" : `${room.pausedName || "A player"} paused the race`;
  $("resumeBtn").hidden = !mine;
}
$("pauseBtn").onclick = () => setPaused(!isPaused());
$("resumeBtn").onclick = () => setPaused(false);

// ── sound, crash effects ──
const sound = new Sound(), sparks = createSparks(scene);
let shake = 0, bumpWait = 0;
// Race music from the admin site's playlist: songs in order, each as many times as set, then round again.
const music = { seq: [], k: 0, el: new Audio(), on: store.get("wg-music") !== "0", playing: false };
music.el.preload = "none";
// Music volume: 0..1 from the Volume panel. Phones ignore audio.volume, so once the sound engine is running the music goes through a gain node too.
music.vol = (() => { const v = parseFloat(store.get("wg-vol-music")); return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1; })();
music.cap = 1; music.race = 1; music.held = false; music.djVol = null; // race setting, and the organiser's live controls (pause, volume)
function capMusic() { music.cap = music.djVol ?? music.race; applyMusicVol(); if (music.cap <= 0) stopMusic(); }
function applyMusicVol() { const v = 0.32 * music.vol * music.cap; if (music.gain) { music.el.volume = 1; music.gain.gain.value = v; } else music.el.volume = v; }
function routeMusic() { if (music.gain || !sound.ctx) return; try { const src = sound.ctx.createMediaElementSource(music.el); music.gain = sound.ctx.createGain(); src.connect(music.gain).connect(sound.ctx.destination); } catch {} applyMusicVol(); }
applyMusicVol();
// Solo games can play one type of music only, and shuffle the order; race links play the organiser's list as set.
music.all = [];
function buildSeq() {
  let list = music.all.filter((x) => !SOLO || !soloOpt.kind || x.kind === soloOpt.kind); if (SOLO && soloOpt.order === "shuffle") list = shuffle([...list], Math.random);
  stopMusic(); music.el.removeAttribute("src"); music.extra = false;
  music.seq = []; for (const x of list) for (let n = 0; n < x.plays; n++) music.seq.push(x); music.k = 0; drawMusicBtn();
}
boot.then((d) => { music.all = d?.songs || []; buildSeq(); drawMore(); });
function playSong(url) { const x = music.seq[music.k]; if (!url && !x) return; music.el.src = url || x.url; if (music.held || music.cap <= 0 || !music.on) { music.playing = false; drawMusicBtn(); return; } music.el.play().then(() => (music.playing = true)).catch(() => (music.playing = false)); drawMusicBtn(); }
music.el.addEventListener("ended", () => { music.playing = false; if (!music.seq.length) return; if (music.extra) music.extra = false; else music.k = (music.k + 1) % music.seq.length; playSong(); }); // after a song the organiser picked, the playlist carries on where it was
music.el.addEventListener("error", () => { if (music.seq.length > 1) { music.k = (music.k + 1) % music.seq.length; setTimeout(playSong, 500); } });
function startMusic() { routeMusic(); if (music.on && !music.held && music.cap > 0 && (music.seq.length || music.el.src) && !music.playing) { if (!music.el.src) playSong(); else music.el.play().then(() => (music.playing = true)).catch(() => {}); } }
function stopMusic() { music.el.pause(); music.playing = false; }
function drawMusicBtn() { const b = $("musBtn"); if (!b) return; b.hidden = !music.seq.length; b.textContent = music.on ? "Music on (B)" : "Music off (B)"; b.setAttribute("aria-pressed", String(music.on)); b.title = music.seq[music.k] ? `Playing: ${music.seq[music.k].name}` : ""; }
function toggleMusic() { music.on = !music.on; store.set("wg-music", music.on ? "1" : "0"); if (music.on) startMusic(); else stopMusic(); drawMusicBtn(); if (SOLO) drawMore(); }
function toggleSound() { sound.setMuted(!sound.muted); /* game sounds only: the music has its own button */ $("sndBtn").textContent = sound.muted ? "Sound off (N)" : "Sound on (N)"; $("sndBtn").setAttribute("aria-pressed", String(!sound.muted)); }
for (const ev of ["pointerdown", "keydown"]) addEventListener(ev, () => { sound.start(); if (state !== "menu") startMusic(); }, { passive: true }); // browsers only allow sound after a tap or key press
$("musBtn").onclick = toggleMusic;
// Volume panel: game sounds and music separately, remembered on this device
const volShow = () => { $("volSfx").value = Math.round(sound.vol * 100); $("volSfxN").textContent = `${Math.round(sound.vol * 100)}%`; $("volMus").value = Math.round(music.vol * 100); $("volMusN").textContent = `${Math.round(music.vol * 100)}%`; };
volShow();
$("volBtn").onclick = () => { const open = $("vol").hidden; $("vol").hidden = !open; $("volBtn").setAttribute("aria-expanded", String(open)); };
$("volSfx").oninput = () => { sound.setVolume($("volSfx").value / 100); if (sound.muted && sound.vol > 0) toggleSound(); volShow(); };
$("volMus").oninput = () => { music.vol = $("volMus").value / 100; store.set("wg-vol-music", String(music.vol)); applyMusicVol(); volShow(); };
$("sndBtn").onclick = toggleSound; $("sndBtn").textContent = sound.muted ? "Sound off (N)" : "Sound on (N)"; $("sndBtn").setAttribute("aria-pressed", String(!sound.muted));
const tierName = { high: "High", medium: "Medium", low: "Low" };
pipe.onTier = (t) => ($("qBtn").textContent = `Quality: ${tierName[t]} (Q)`); pipe.onTier(pipe.tier); $("qBtn").onclick = () => pipe.nextTier();
function crash(k) {
  sound.crash(0.35 + k); shake = Math.min(1.3, shake + 0.3 + k);
  sparks.burst(car.x - Math.sin(car.h) * 2.2, car.y + 0.6, car.z - Math.cos(car.h) * 2.2, Math.round(16 + 50 * k), 5 + 12 * k);
}
// Small notes (items, boosts, pick-ups, slow-downs, places) slide in on the right, so they never cover a question.
function toast(html, ms = 2200) { const box = $("toasts"), d = document.createElement("div"); d.innerHTML = html; box.append(d); while (box.children.length > 3) box.firstChild.remove(); setTimeout(() => d.remove(), ms); }
// The answer to a question shows straight away, where the question was, and goes before the next one.
function answerFlash(html, ok) { const a = $("answer"); a.innerHTML = html; a.className = "hud card " + (ok ? "ok" : "no"); a.hidden = false; clearTimeout(answerFlash.t); answerFlash.t = setTimeout(() => (a.hidden = true), 1800); }
function banner(html, ms = 2600) { const b = $("banner"); b.innerHTML = html; b.classList.add("show"); clearTimeout(banner.t); banner.t = setTimeout(() => b.classList.remove("show"), ms); }

// ── what the player holds and what is acting on them ──
const P = { points: 0, picked: 0, boost: 0, slowT: 0, slowCap: 1, shield: 0, siren: 0, items: [], sel: 0, stop: null, hold: 0, right: 0, asked: 0, lastI: 0, ev: emptyEv(), cps: [], sec: 0 };
// Points so far, without speed (that is settled at the end). ev = what you did, by category; the server scores the race from it.
function refreshPts(send = true) { const s = scorePlayer({ ev: P.ev }); P.points = s.team + s.values + s.know + SCORE.box * Math.min(P.ev.boxes, SCORE.boxMax); if (send && net && racing) net.send({ t: "ev", ev: P.ev, fr: frac() }); }
const frac = () => { const s0 = LENGTHS[lenNow].start; return Math.max(0, Math.min(1, (car.i - s0) / (road.finish - s0))); };
function reachedSection(k) { // a new part of the route: being there early earns speed points
  if (net) { net.send({ t: "cp", k }); return; }
  P.cps.push(1 + [...others.values()].filter((o) => o.done || road.sec[Math.max(0, Math.min(N - 1, Math.round(o.i)))] >= k).length);
}
function resetPlay() { Object.assign(P, { points: 0, picked: 0, boost: 0, slowT: 0, slowCap: 1, shield: 0, siren: 0, items: [], sel: 0, stop: null, hold: 0, right: 0, asked: 0, lastI: car.i, ev: emptyEv(), cps: [], sec: road.sec[car.i] }); refreshPts(false); quizKey = ""; drawItems(); }
function drawItems() {
  $("items").innerHTML = P.items.length ? P.items.map((k, n) => `<button type="button" class="it${n === P.sel ? " on" : ""}" data-n="${n}" title="${ITEMS[k].note}"><span aria-hidden="true">${ITEMS[k].icon}</span>${ITEMS[k].name}</button>`).join("") + `<small><kbd>Space</kbd> choose · <kbd>Enter</kbd> use</small>` : "";
  $("items").hidden = !P.items.length;
}
function cycleItem() { if (P.items.length) { P.sel = (P.sel + 1) % P.items.length; drawItems(); sound.beep(700, 0.05); } }
function useItem(n = P.sel) {
  const k = P.items[n]; if (!k || state !== "race") return;
  P.items.splice(n, 1); P.sel = Math.min(P.sel, Math.max(0, P.items.length - 1)); drawItems();
  if (k === "turbo") P.boost = Math.max(P.boost, 4); else if (k === "shield") P.shield = 8; else if (k === "siren") P.siren = 6; else { P.slowT = 0; P.boost = Math.max(P.boost, 2); }
  sound.beep(990, 0.12); toast(`${ITEMS[k].icon} ${ITEMS[k].name}<small>${ITEMS[k].note}</small>`, 1800);
}
$("items").onclick = (e) => { const b = e.target.closest("[data-n]"); if (b) useItem(+b.dataset.n); };
// Runs every physics step for your own car, after it has moved.
function playEffects(dt) {
  for (const k of ["shield", "siren", "slowT"]) P[k] = Math.max(0, P[k] - dt);
  if (P.boost > 0) { P.boost -= dt; const e = 13 * dt; car.x -= Math.sin(car.h) * e; car.z -= Math.cos(car.h) * e; }
  if (P.slowT > 0) car.v = Math.min(car.v, CAR.max * P.slowCap);
  const near = (o, w = 1.6) => Math.abs(o.i - car.i) <= 1 && Math.abs(o.lat - car.lat) < w;
  for (const h of course.hazards) if (!h.hit && near(h)) {
    h.hit = true; if (h.mesh) h.mesh.visible = false; const H = HAZARDS[h.type];
    if (P.shield > 0) { toast("🛡️ Shield blocked it", 1500); sound.beep(500, 0.1); continue; }
    P.slowT = H.time; P.slowCap = H.cap; P.ev.haz[h.type]++; refreshPts(); car.v = Math.min(car.v, CAR.max * H.cap); crash(0.25); toast(`${H.icon} ${H.label}<small>${H.note}</small>`, 2200);
  }
  for (const p of course.pads) if (near(p, 1.8) && !(p.cool > rt)) { p.cool = rt + 2; P.boost = Math.max(P.boost, 3); sound.beep(880, 0.1); toast("🚀 Boost pad", 1200); }
  for (const b of course.boxes) if (!b.taken && near(b, 1.8)) {
    b.taken = true; if (b.mesh) b.mesh.visible = false;
    if (P.items.length < 3) { P.items.push(b.item); drawItems(); toast(`${ITEMS[b.item].icon} You got ${ITEMS[b.item].name}<small>Space to choose, Enter to use</small>`, 2000); } else { P.ev.boxes++; refreshPts(); toast(P.ev.boxes <= SCORE.boxMax ? `+${SCORE.box} speed<small>Your hands are full</small>` : "Your hands are full", 1400); }
    sound.beep(1180, 0.12);
  }
  // questions: the road you are on half-way along the split is your answer
  // questions: your answer counts the moment the roads part and you are plainly on one of them (or, at the latest, half-way along)
  for (const x of course.quiz) { if (x.done || car.i < x.i + SPLIT.mouth || car.i - P.lastI >= 8) continue; const d = x.i + QUIZ.decide;
    let k = laneNow(road, x, car.i, car.lat); if (k < 0) { if (!(P.lastI < d && car.i >= d)) continue; k = routeAt(road, x, car.i, car.lat); }
    x.done = true; P.asked++; x.took = k; quizKey = "";
    if (k === x.right) { P.right++; P.ev.q[x.cat][0]++; refreshPts(); P.boost = Math.max(P.boost, 3); sound.beep(880, 0.12); setTimeout(() => sound.beep(1320, 0.2), 120); answerFlash(`✅ Right! ${esc(x.answers[x.right])}<small>+${SCORE.right} ${esc(CAT_NAMES[x.cat])} · speed boost</small>`, true); }
    else {
      P.ev.q[x.cat][1]++; refreshPts(); const jam = x.routes[k] === "S"; // the straight road can't be made longer, so for a wrong answer it is jammed instead
      if (P.shield <= 0 || jam) { P.slowT = jam ? ((slotEnd(x.i) - SPLIT.mouth - car.i) * 2) / (CAR.max * QUIZ.jamCap) : QUIZ.slowT; P.slowCap = jam ? QUIZ.jamCap : QUIZ.slowCap; }
      sound.beep(220, 0.3); answerFlash(`❌ Wrong road${jam ? " · it's jammed" : " · the long way round"}<small>The answer was ${esc(x.answers[x.right])} · ${SCORE.wrong} ${esc(CAT_NAMES[x.cat])}</small>`, false);
    }
  }
  P.lastI = car.i;
  // colleagues: drive into the green lane and the car stops by itself, picks them up, then gets a boost
  if (!P.stop) for (const p of course.picks) if (!p.used && car.i >= p.i - PICK_LEN && car.i <= p.i + 1 && car.lat > HW[car.i] - 4) { P.stop = p; P.hold = 0; break; }
  if (P.stop) {
    const p = P.stop, left = (p.i - 2 - car.i) * 2; // metres to where the colleague stands
    if (car.lat < HW[car.i] - 4.6 || car.i > p.i + 3) P.stop = null;
    else if (Math.abs(car.v) < 1.6 && left < 5) { car.v = 0; P.hold += dt; if (P.hold > 0.7) { p.used = true; if (p.mesh) p.mesh.visible = false; if (p.lane) p.lane.visible = false; P.stop = null; P.ev.picks++; P.picked++; refreshPts(); P.boost = 5; sound.beep(880, 0.15); setTimeout(() => sound.beep(1320, 0.25), 140); toast(`🤝 ${esc(p.name)} is in the car!<small>+${SCORE.pick} teamwork · boost for 5 s</small>`, 2400); } }
  }
}
// While picking up, the car drives itself: it brakes in time to stop beside the colleague.
function stopInput(steer) { const p = P.stop, left = (p.i - 2 - car.i) * 2, need = (car.v * car.v) / (2 * 30) + 2; return { up: left > need + 6 && car.v < 9, down: left <= need && car.v > 1.2, steer: steer * 0.3 }; }
const stopping = () => !!P.stop;

// ── game state ──
// rt = race clock in seconds (below zero during the countdown). In a race room it comes from the server, so everyone agrees.
let state = "menu", rt = -3, camMode = 0, acc = 0, lastSec = -1, auto = false, autoDrive = null, lastBeep = 9, throttle = 0, steerIn = 0, standT = 0, myDone = 0, lenNow = raceLen;
let net = null, room = null, myId = null, raceSeen = -1, sendT = 0, camSnap = true, quizKey = "";
const myNear = [];
const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const bestKey = () => `wg-best-${lenNow}`, best = () => parseFloat(store.get(bestKey())) || 0;
const ordinal = (n) => n + (["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || "th");
const entries = () => { const list = [...others.values()].map((o) => ({ id: o.id, name: o.name, col: o.col, i: o.i, done: o.done })); if (racing || myDone) list.push({ id: "me", name: "You", col: "#ffffff", i: car.i, done: myDone, me: true }); return list.sort((a, b) => (b.done ? 1e7 - b.done : b.i) - (a.done ? 1e7 - a.done : a.i)); };

// ── menu and lobby ──
function buildMenu() {
  $("cars").innerHTML = Object.entries(CARS).map(([id, c]) => `<button type="button" class="pick car" data-car="${id}" aria-pressed="${id === myCar}"><img src="/cars/${id}.webp" alt="" width="200" height="120" decoding="async"><i style="background:${c.color}"></i><b>${esc(c.label)}</b><small>${esc(c.model)}</small></button>`).join("");
  $("lens").innerHTML = Object.entries(LENGTHS).filter(([id]) => (SOLO ? SOLO_LENS.includes(id) : id !== "long" || !net)).map(([id, l]) => `<button type="button" class="pick len" data-len="${id}" aria-pressed="${id === raceLen}"><b>${l.label}</b><small>${l.note}</small></button>`).join("");
}
const sendProfile = () => net?.send({ t: "profile", name: myName || "Driver", car: myCar, color: CARS[myCar].color });
$("pname").value = myName;
$("pname").oninput = () => { myName = $("pname").value.trim().slice(0, 18); store.set("wg-name", myName); sendProfile(); };
$("cars").onclick = (e) => { const b = e.target.closest("[data-car]"); if (!b) return; myCar = b.dataset.car; store.set("wg-car", myCar); buildMenu(); setMyCar(myCar); sendProfile(); camSnap = true; };
$("lens").onclick = (e) => { const b = e.target.closest("[data-len]"); if (!b) return; raceLen = b.dataset.len; store.set("wg-length", raceLen); if (!net && raceLen === "long" && routeFor("long")) return; buildMenu(); if (!net) { setupRace({ len: raceLen, set: soloSettings() }); lenNow = raceLen; showBest(); } camSnap = true; };
// Solo settings: computer drivers, obstacles, and music under More settings.
function drawSoloSet() {
  $("soloSet").hidden = !SOLO; if (!SOLO) return;
  $("opp").value = soloOpt.opp; $("oppN").textContent = soloOpt.opp ? `${soloOpt.opp} computer driver${soloOpt.opp === 1 ? "" : "s"}` : "Just you, no computer drivers";
  $("obs").innerHTML = Object.entries(OBSTACLES).map(([id, o]) => `<button type="button" class="pick len" data-obs="${id}" aria-pressed="${id === soloOpt.obs}"><b>${o.label}</b><small>${o.note}</small></button>`).join("");
}
function drawMore() {
  if (!SOLO) return;
  const kinds = [...new Set(music.all.map((x) => x.kind).filter(Boolean))].sort();
  if (soloOpt.kind && !kinds.includes(soloOpt.kind)) soloOpt.kind = "";
  $("musOn").checked = music.on; $("musKind").innerHTML = `<option value="">All types</option>` + kinds.map((k) => `<option value="${esc(k)}"${k === soloOpt.kind ? " selected" : ""}>${esc(k)}</option>`).join("");
  $("musKindRow").hidden = !kinds.length; $("musOrderRow").hidden = music.all.length < 2; $("musOrder").value = soloOpt.order;
  $("musNone").hidden = music.all.length > 0; $("musNone").textContent = mediaOff ? "Music and billboard pictures are off for today: the game has had its most visits for the day. Everything else works as usual." : "No songs have been added yet.";
  for (const id of ["musKind", "musOrder"]) $(id).disabled = !music.on || !music.all.length;
}
let mediaOff = false;
let soloQs = null, topicNow = null, topicList = [], EDN = { groupMax: 4, installUrl: "" }; // soloQs: null = the starter questions, [] = no trivia
function drawTopic() {
  const has = topicList.length > 0; $("topicRow").hidden = !has; $("topicNow").hidden = !has;
  if (!has) return;
  const w = wantTopic();
  $("topic").innerHTML = `<option value="random">A random topic</option>` + topicList.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("") + `<option value="none">No trivia (just race)</option>`;
  $("topic").value = topicList.some((t) => t.id === w) || w === "none" ? w : "random";
  $("topicNow").textContent = w === "none" ? "No questions this race: just the race." : topicNow ? `This race: ${topicNow.name}` : "";
}
function useTopic(d) { topicList = d?.topics || []; topicNow = d?.topic || null; soloQs = !topicList.length ? null : topicNow ? topicNow.questions || [] : []; drawTopic(); }
// Group links made here: up to EDN.groupMax players. The link is remembered on this device; making another one opens it.
const ownerId = () => { let id = store.get("wg-owner"); if (!/^[a-z0-9-]{16,40}$/i.test(id || "")) { id = (crypto.randomUUID?.() || Array.from({ length: 24 }, () => "abcdefghijkmnpqrstuvwxyz23456789"[Math.floor(Math.random() * 32)]).join("")); store.set("wg-owner", id); } return id; };
function drawFriends() {
  $("fCap").innerHTML = Array.from({ length: Math.max(1, EDN.groupMax - 1) }, (_, k) => k + 2).map((n) => `<option value="${n}">${n} players</option>`).join("");
  $("fCap").value = String(Math.min(EDN.groupMax, intIn(store.get("wg-fcap"), 2, EDN.groupMax, EDN.groupMax)));
  $("fNote").textContent = `Make a link for up to ${EDN.groupMax} players. Everyone who opens it races together. The link keeps working, and you can change it later; it is deleted after 7 days without use.`;
}
function capNote(d) {
  if (!d?.over) { $("capNote").hidden = true; return; }
  const next = new Date(); next.setUTCHours(24, 0, 0, 0); const mins = Math.max(1, Math.round((next - Date.now()) / 60000));
  $("capNote").hidden = false;
  $("capNote").innerHTML = `<b>Today's free capacity has been used up. Check back tomorrow.</b> It resets at 1:00 am Lagos time (midnight UTC), in about ${mins >= 60 ? Math.floor(mins / 60) + " h " : ""}${mins % 60} min. Group races are paused until then; solo races still work, without music and pictures.` +
    (EDN.installUrl ? ` Want your own copy of this game? <a href="${esc(EDN.installUrl)}" target="_blank" rel="noopener">Download or clone it from this page</a>.` : "");
}
boot.then((d) => { mediaOff = SOLO && d?.media === false; if (d?.edition) EDN = d.edition; capNote(d); drawFriends(); $("friends").hidden = !SOLO || !d?.edition; if (SOLO) { useTopic(d); soloPreview(); } drawMore(); });
$("topic").onchange = async () => {
  const w = $("topic").value; store.set("wg-topic", w); $("topicNow").textContent = "Loading…";
  const d = await fetch("/api/topic/" + encodeURIComponent(w)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (d) { topicNow = d.topic; soloQs = d.topic ? d.topic.questions || [] : []; if (!mediaOff) applyBoards(d.billboards); }
  drawTopic(); soloPreview();
};
$("fCap").onchange = () => store.set("wg-fcap", $("fCap").value);
$("fMake").onclick = async () => {
  $("fMake").disabled = true; $("fMsg").textContent = "Making your link…";
  try {
    const r = await fetch("/api/rooms", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ owner: ownerId(), cap: +$("fCap").value, laps: LENGTHS[raceLen].laps, topic: wantTopic() }) });
    const d = await r.json();
    if (!d.code) throw new Error(d.error || "Could not make a link. Please try again.");
    if (d.hostKey) store.set("wg-host-" + d.code, JSON.stringify(d.hostKey));
    store.set("wg-mylink", d.code);
    $("fMsg").textContent = d.existing ? "You already have a group link: opening it." : "Link made: opening it.";
    location.href = location.pathname + "?room=" + d.code;
  } catch (e) { $("fMsg").textContent = e.message; $("fMake").disabled = false; }
};
const soloPreview = () => { if (!net) { setupRace({ len: raceLen, set: soloSettings() }); camSnap = true; } };
$("opp").oninput = () => { soloOpt.opp = intIn($("opp").value, 0, 10, 5); store.set("wg-opp", String(soloOpt.opp)); drawSoloSet(); };
$("opp").onchange = soloPreview;
$("obs").onclick = (e) => { const b = e.target.closest("[data-obs]"); if (!b) return; soloOpt.obs = b.dataset.obs; store.set("wg-obs", soloOpt.obs); drawSoloSet(); soloPreview(); };
$("musOn").onchange = () => { if ($("musOn").checked !== music.on) toggleMusic(); drawMore(); };
$("musKind").onchange = () => { soloOpt.kind = $("musKind").value; store.set("wg-mkind", soloOpt.kind); buildSeq(); };
$("musOrder").onchange = () => { soloOpt.order = $("musOrder").value === "shuffle" ? "shuffle" : "list"; store.set("wg-morder", soloOpt.order); buildSeq(); };
function showBest() { $("ovBest").textContent = !net && best() ? `Your best on this length: ${fmt(best())}` : ""; }
function startSolo() {
  reportSolo(false); // a race given up part way counts too
  lenNow = raceLen; if (soloOpt.order === "shuffle") buildSeq(); /* a new order each race */ setupRace({ seed: 1 + Math.floor(Math.random() * 1e6), len: raceLen, set: soloSettings() }); rt = -3; state = "count"; lastSec = -1; lastBeep = 9; shake = 0; myDone = 0; pausedSolo = false; soloWall = performance.now();
  $("overlay").hidden = true; camSnap = true; sound.start(); startMusic(); soloOpen = true;
}
$("go").onclick = () => { sound.start(); if (!net) return startSolo(); if (room && room.hostId === myId) net.send({ t: "start", laps: LENGTHS[raceLen].laps }); };
$("copy").onclick = async () => { try { await navigator.clipboard.writeText(location.href); $("copy").textContent = "Link copied"; } catch { $("link").select(); } };
$("toLobby").onclick = () => net?.send({ t: "lobby" });
// The person who made a group link changes its players or trivia, on the same link.
$("lSave").onclick = async () => {
  $("lSave").disabled = true; $("lMsg").textContent = "Saving…";
  const body = { hostKey: hostKeyFor(roomCode), cap: +$("lCap").value, topic: $("lTopic").value };
  const d = await fetch(`/api/rooms/${roomCode}/settings`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json()).catch(() => ({ error: "Couldn't save. Please try again." }));
  $("lMsg").textContent = d.error || "Saved. Everyone on this link sees the change."; $("lSave").disabled = false;
};
function drawLobby() {
  const r = room, host = r.hostId === myId, live = r.phase === "countdown" || r.phase === "racing";
  $("lobby").hidden = false; $("solo").hidden = true; $("soloSet").hidden = true; $("link").value = location.href; $("ovTitle").textContent = r.name || "Lekki Run";
  $("players").innerHTML = r.players.map((p) => `<li><i style="background:${esc(p.color)}"></i>${esc(p.name)}${p.id === myId ? " (you)" : ""}${p.id === r.hostId ? " · host" : ""}<small>${esc(CARS[p.car]?.label || "")}</small></li>`).join("");
  $("pcount").textContent = `${r.players.length} of ${r.cap} players`;
  $("lensWrap").hidden = !(host && !r.managed);
  $("linkSet").hidden = !(host && r.link && !live);
  if (r.link) {
    $("lCap").innerHTML = Array.from({ length: Math.max(1, EDN.groupMax - 1) }, (_, k) => k + 2).map((n) => `<option value="${n}"${n === r.cap ? " selected" : ""}>${n} players</option>`).join("");
    $("lTopic").innerHTML = (topicList.length ? `<option value="random">A random topic</option>` + topicList.map((t) => `<option value="${esc(t.id)}"${t.name === r.topicName ? " selected" : ""}>${esc(t.name)}</option>`).join("") : `<option value="default">The usual questions</option>`) + `<option value="none"${r.noQuiz ? " selected" : ""}>No trivia (just race)</option>`;
    $("lInfo").textContent = (r.noQuiz ? "No trivia" : r.topicName ? `Trivia: ${r.topicName}` : "") + (r.noQuiz || r.topicName ? " · " : "") + `Up to ${r.cap} players`;
  } $("toLobby").hidden = !(host && !r.managed && r.phase === "results");
  $("go").hidden = !host || live || r.managed; // admin races start from the admin site (or its join timer), never from here
  $("go").textContent = r.phase === "results" ? "Race again" : "Start the race";
  const left = r.autoAt && !live ? Math.max(0, Math.round((r.autoAt - (net ? net.now() : Date.now())) / 1000)) : -1;
  $("lobbyMsg").textContent = left >= 0 ? `The race starts by itself in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}. Anyone who opens the link before then races.` : live ? "A race is running. You are watching; you can race in the next one." : r.managed ? "Waiting for the organiser to start the race." : host ? (r.players.length < 2 ? "Share the link, then start when everyone is in. You can also start alone." : "Everyone in? Start when ready.") : r.managed && !r.hostId ? "Waiting for the organiser to start the race." : "Waiting for the host to start the race.";
  if (r.phase === "results") $("ovText").innerHTML = `<ol class="res">${r.results.map((x) => `<li${x.id === myId ? ' class="me"' : ""}>${esc(x.name)} · ${x.score} pts${x.cats ? ` (${CAT_ORDER.map((k) => `${esc(CAT_NAMES[k])} ${x.cats[k]}`).join(", ")})` : ""} · ${x.time ? fmt(x.time / 1000) : "still on the road"}</li>`).join("")}</ol><button class="btn ghost" type="button" id="showBoard">Show the leaderboard</button>`;
  else $("ovText").textContent = "Everyone who opens this link joins the same race and sees each other on the road.";
  drawSpec();
  if ($("showBoard")) $("showBoard").onclick = () => showBoard(r.results, myId);
}
setInterval(() => { if (room?.autoAt && !$("overlay").hidden) drawLobby(); }, 1000); // join timer countdown
let lobbyKey = "", djSeen = -1;
// The organiser's music controls (admin site): each new command once; on joining, just the current pause and volume.
function applyDj(d) {
  if (!d || d.n === djSeen) return; const fresh = djSeen >= 0; djSeen = d.n;
  music.held = !!d.paused; music.djVol = d.vol === null || d.vol === undefined ? null : d.vol / 100; capMusic();
  if (music.held) stopMusic();
  if (!fresh) return;
  if (d.act === "play" && d.songId) { const k = music.seq.findIndex((x) => x.id === d.songId); if (k >= 0) { music.k = k; music.extra = false; playSong(); } else { music.extra = true; playSong("/api/song/" + d.songId); } }
  else if (d.act === "next" && music.seq.length) { music.extra = false; music.k = (music.k + 1) % music.seq.length; playSong(); }
  else if (d.act === "resume" || d.act === "vol" || d.act === "reset") startMusic();
  drawMusicBtn();
}
function onRoom(r, you) {
  // This race needs the other road: switch in the lobby, or when a new race starts (never in the middle of one).
  const between = r.phase === "lobby" || r.phase === "results" || r.raceId !== raceSeen;
  if (between && routeFor(r.managed && r.lekki?.length === "long" ? "long" : "")) return;
  const first = !room; room = r; myId = you; if (first) sendProfile();
  applyDj(r.dj);
  for (const x of r.results || []) { const o = others.get(x.id); if (o && x.time) o.done = x.time / 1000; }
  if ((r.phase === "countdown" || r.phase === "racing") && r.raceId !== raceSeen) {
    raceSeen = r.raceId; lenNow = r.managed ? (LENGTHS[r.lekki?.length] ? r.lekki.length : "full") : LEN_BY_LAPS[r.raceLaps] || "full";
    const players = r.players.filter((p) => p.id in r.grid).map((p) => ({ ...p, slot: r.grid[p.id], me: p.id === myId }));
    if (CARS[myCar]) setMyCar(myCar);
    setupRace({ seed: Number(r.seed) || 1, len: lenNow, slot: myId in r.grid ? r.grid[myId] : -1, players, set: r.lekki || DEFAULT_SETTINGS, questions: r.questions, managed: r.managed || r.noQuiz });
    state = "count"; myDone = 0; lastSec = -1; lastBeep = 9; shake = 0; camSnap = true; $("overlay").hidden = true; sound.start(); startMusic();
  } else if (r.phase === "results" || r.phase === "lobby") {
    if (state !== "menu") { state = "menu"; sound.idle(); } $("overlay").hidden = false;
    // the road behind the lobby shows this race's own questions and settings, not the practice ones
    const len = r.managed ? (LENGTHS[r.lekki?.length] ? r.lekki.length : "full") : raceLen, key = JSON.stringify([r.seed, len, r.lekki, (r.questions || []).map((q) => q.q)]);
    if (key !== lobbyKey) { lobbyKey = key; setupRace({ seed: Number(r.seed) || 1, len, set: r.lekki || DEFAULT_SETTINGS, questions: r.questions, managed: r.managed || r.noQuiz }); }
  }
  if (r.phase === "results" && r.results?.[0]?.cats && boardSeen !== r.raceId) { boardSeen = r.raceId; showBoard(r.results, myId); }
  if (isPaused()) { sound.idle(); for (const k in keys) keys[k] = false; }
  drawPause(); drawLobby();
}
// Each sample carries the time the other driver's browser took it (c[9]); older servers didn't send it, so fall back to the snapshot time.
function onSnap(cars, now) { for (const c of cars) { const o = others.get(c[0]); if (!o) continue; const t = c[9] || now, b = o.buf; if (b.length && t <= b[b.length - 1].t) continue; b.push({ t, x: c[1], z: c[2], h: c[3], s: c[4], p: c[5], y: c[7], sc: c[8] }); if (b.length > 16) b.shift(); } }
async function enterRoom() {
  $("lobby").hidden = false; $("solo").hidden = true; $("go").hidden = true;
  boot.then((d) => { if (d?.edition) EDN = d.edition; topicList = d?.topics || []; capNote(d); if (room) drawLobby(); });
  const info = await fetch(`/api/rooms/${roomCode}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!info) { $("lobbyMsg").textContent = "This race link is not valid. Ask the organiser for a new one."; return; }
  if (info.closed) { $("lobbyMsg").textContent = "This race link is switched off for now."; return; }
  if (info.full) { $("lobbyMsg").textContent = "This race is full. You can still watch once it starts."; }
  net = joinRoom(roomCode, { name: myName || "Driver", car: myCar, color: CARS[myCar].color }, { room: onRoom, snap: onSnap, notice: (text) => { $("lobbyMsg").textContent = text; banner(text, 6000); }, closed: (why) => { $("overlay").hidden = false; $("lobbyMsg").textContent = why; $("go").hidden = true; } });
}
// spectators: small name boxes at the bottom right to choose whose car to watch
function drawSpec() {
  const show = !!net && !racing && state !== "menu" && others.size > 0; $("spec").hidden = !show; if (!show) return;
  if (!others.has(watch)) watch = others.keys().next().value;
  $("spec").innerHTML = `<span>Watching</span>` + [...others.values()].map((o) => `<button type="button" data-id="${esc(o.id)}" aria-pressed="${o.id === watch}"><i style="background:${esc(o.col)}"></i>${esc(o.name)}</button>`).join("");
}
$("spec").onclick = (e) => { const b = e.target.closest("[data-id]"); if (b) { watch = b.dataset.id; camSnap = true; drawSpec(); } };
function cycleWatch(d) { if (racing || !others.size) return; const ids = [...others.keys()], k = ids.indexOf(watch); watch = ids[(k + d + ids.length) % ids.length]; camSnap = true; drawSpec(); }

// ── physics ──
function hitOthers() {
  const fx = -Math.sin(car.h), fz = -Math.cos(car.h), rx = -fz, rz = fx;
  for (const o of others.values()) {
    const dx = o.x - car.x, dz = o.z - car.z; if (Math.abs(dx) + Math.abs(dz) > 9) continue;
    const along = dx * fx + dz * fz, side = dx * rx + dz * rz; if (Math.abs(along) > 4.5 || Math.abs(side) > 1.9) continue;
    const push = Math.min((1.9 - Math.abs(side)) * 0.5, 0.1) * (side >= 0 ? -1 : 1); car.x += rx * push; car.z += rz * push; // a little each step, so cars slide apart instead of snapping
    if (along > 0 && Math.abs(side) < 1.5 && car.v > o.s) { const dv = car.v - o.s; car.v = o.s; if (dv > 4 && bumpWait <= 0) { bumpWait = 0.5; crash(Math.min(0.5, dv / 40)); } }
  }
}
// A solo race ends after its time limit (pauses included), so a game left open doesn't run on.
let soloWall = 0; const SOLO_LIMIT = () => ({ short: 8, medium: 8, full: 12, long: 18 })[lenNow] || 12;
function timeUp() { finishMe(true); }
// ── play stats: one short report per solo race (finished, time up, started again or left) ──
let soloOpen = false;
function reportSolo(done) {
  if (net || !soloOpen) return; soloOpen = false;
  if (rt < 5) return; // left in the first seconds: not really a game
  const s0 = LENGTHS[lenNow].start, progress = done ? 1 : Math.max(0, Math.min(1, (car.i - s0) / (road.finish - s0)));
  const body = JSON.stringify({ pid: playerId(), dev: DEVICE, secs: Math.round(rt), progress, done: !!done, len: lenNow, bots: soloOpt.opp, name: myName || "" });
  try { if (!navigator.sendBeacon?.("/api/plays", new Blob([body], { type: "application/json" }))) fetch("/api/plays", { method: "POST", body, keepalive: true, headers: { "content-type": "application/json" } }).catch(() => {}); } catch {}
}
addEventListener("pagehide", () => { if (state === "race") reportSolo(false); });
function finishMe(late = false) {
  reportSolo(!late);
  myDone = late ? 0 : rt; sound.idle(); racing = false; state = "done"; pausedSolo = false; drawPause();
  // Reaching the finish first doesn't make you the winner: points from every category decide it, shown when the race ends.
  if (net) { net.send({ t: "finish", time: Math.round(rt * 1000), score: P.points, ev: P.ev }); watch = [...others.values()].find((o) => !o.done)?.id || others.keys().next().value || null; banner(`You made it to the finish!<small>Final scores when the race ends · watching the others</small>`, 4500); drawSpec(); return; }
  const prev = best(); if (!late && (!prev || rt < prev)) store.set(bestKey(), rt.toFixed(2));
  // Solo practice: score you and the computer drivers the same way the server scores a real race.
  const done = [{ id: "me", t: rt }, ...[...others.values()].filter((o) => o.done).map((o) => ({ id: o.id, t: o.done }))].sort((a, b) => a.t - b.t).map((x) => x.id);
  const s0 = LENGTHS[lenNow].start, list = [{ id: "me", name: myName || "You", color: CARS[myCar].color, place: late ? 0 : done.indexOf("me") + 1, time: late ? null : rt * 1000, progress: late ? Math.max(0, Math.min(1, (car.i - s0) / (road.finish - s0))) : 1, cps: P.cps, ev: P.ev },
    ...[...others.values()].map((o) => ({ id: o.id, name: o.name, color: o.col, place: done.indexOf(o.id) + 1, time: o.done ? o.done * 1000 : null, progress: Math.max(0, Math.min(1, (o.i - s0) / (road.finish - s0))), cps: [], ev: o.ev || emptyEv() }))]
    .map((x) => ({ ...x, s: scorePlayer(x) }));
  const res = rank(list).map((x, k) => ({ id: x.id, name: x.name, color: x.color, rank: k + 1, place: x.place, time: x.time, progress: x.progress, score: x.s.total, cats: { speed: x.s.speed, team: x.s.team, values: x.s.values, know: x.s.know }, detail: { ev: x.s.ev, clean: x.s.clean } }));
  if (late) return showBoard(res, "me", { solo: true, note: `Time's up: a ${LENGTHS[lenNow].label} race ends after ${SOLO_LIMIT()} minutes. Everyone is scored by how far they got.` });
  showBoard(res, "me", { solo: true, note: (!prev || rt < prev ? "New best time! " : `Your best time: ${fmt(prev)}. `) + `You got home in ${fmt(rt)}. Computer drivers still on the road are scored by how far they got.` });
}
// ── the leaderboard at the end of a race ──
const CAT_COL = { speed: "#38bdf8", team: "#4ade80", values: "#f472b6", know: "#facc15" }, CAT_ORDER = ["speed", "team", "values", "know"];
let boardSeen = -1, confettiStop = null;
function showBoard(results, meId, { solo = false, note = "" } = {}) {
  if (!results?.length) return;
  const w = results[0], max = Math.max(1, ...results.flatMap((r) => CAT_ORDER.map((k) => r.cats?.[k] || 0)));
  $("boardKick").textContent = solo ? "Practice results" : `${room?.name || "Race"} · results`;
  $("boardTitle").textContent = w.id === meId ? "You won!" : `${w.name} wins!`;
  const ev = w.detail?.ev || emptyEv();
  $("winner").innerHTML = `<span class="trophy" aria-hidden="true">🏆</span><span class="wname">${esc(w.name)} · ${w.score} points</span>
    <span class="wline">${esc(story({ place: w.place, s: { ev } }))}</span>
    <span class="wcats">${CAT_ORDER.map((k) => `<span>${esc(CAT_NAMES[k])} ${w.cats?.[k] ?? 0}</span>`).join("")}</span>`;
  const ord = (n) => n + (["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || "th");
  $("lb").innerHTML = results.map((r) => `<li class="${r.id === meId ? "me" : ""}"><span class="rk">${r.rank}</span>
    <span class="nm"><i style="background:${esc(r.color)}"></i>${esc(r.name)}${r.id === meId ? " (you)" : ""} <small>${r.place ? `${ord(r.place)} home · ${fmt((r.time || 0) / 1000)}` : `${Math.round((r.progress || 0) * 100)}% of the way`}</small></span>
    <span class="tot">${r.score} <small>pts</small></span>
    <span class="bars">${CAT_ORDER.map((k) => `<span class="bar" style="--c:${CAT_COL[k]};--w:${Math.max(0, Math.round((100 * (r.cats?.[k] || 0)) / max))}%">${esc(CAT_NAMES[k])} ${r.cats?.[k] ?? 0}<b></b></span>`).join("")}</span></li>`).join("");
  $("boardNote").textContent = note || (room?.endedBy === "time" ? "The time limit was reached: drivers still on the road were scored where they stopped." : "");
  $("boardClose").textContent = solo ? "Race again" : "Close";
  $("board").hidden = false; $("boardClose").focus();
  const rows = [...$("lb").children]; rows.reverse().forEach((li, k) => setTimeout(() => li.classList.add("in"), 250 + k * 160)); // last place first, the winner last
  setTimeout(() => { confetti(); [523, 659, 784, 1047].forEach((f, k) => setTimeout(() => sound.beep(f, 0.18), k * 140)); }, 250 + rows.length * 160);
}
function closeBoard() { $("board").hidden = true; confettiStop?.(); if (!net) { $("ovTitle").textContent = "Lekki Run"; $("go").textContent = "Race again"; $("overlay").hidden = false; } }
$("boardClose").onclick = closeBoard;
addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("board").hidden) closeBoard(); });
function confetti() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const cv = $("confetti"), g = cv.getContext("2d"), W = (cv.width = innerWidth), H = (cv.height = innerHeight), cols = ["#facc15", "#f472b6", "#38bdf8", "#4ade80", "#f97316", "#ffffff"];
  const bits = Array.from({ length: 160 }, () => ({ x: Math.random() * W, y: -20 - Math.random() * H * 0.6, vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 3, r: Math.random() * 6.3, vr: (Math.random() - 0.5) * 0.3, s: 6 + Math.random() * 6, c: cols[Math.floor(Math.random() * cols.length)] }));
  let t0 = performance.now(), on = true; confettiStop = () => { on = false; g.clearRect(0, 0, W, H); };
  const step = (now) => { if (!on) return; g.clearRect(0, 0, W, H); for (const b of bits) { b.x += b.vx; b.y += b.vy; b.r += b.vr; g.save(); g.translate(b.x, b.y); g.rotate(b.r); g.fillStyle = b.c; g.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2); g.restore(); } if (now - t0 < 5000) requestAnimationFrame(step); else confettiStop(); };
  requestAnimationFrame(step);
}
function physics(dt) {
  if (state === "count") { if (!net) rt += dt; const s = Math.ceil(-rt); if (s !== lastBeep && s > 0 && s < 4) { lastBeep = s; sound.beep(520, 0.12); } if (rt >= 0) { state = "race"; sound.beep(1040, 0.5); banner("GO!", 900); } return; }
  if (state !== "race" && !(state === "done" && net)) return;
  if (!net) rt += dt;
  for (const o of others.values()) { // computer drivers (solo practice)
    if (!o.ai) continue; const c = o.ai.c; rivalRoute(o);
    const input = o.done ? { up: false, down: c.v > 1, steer: 0 } : o.ai.drive(c, road, traffic, dt, rt);
    if (o.ai.slow && c.v > 15) { input.up = false; input.down = c.v > 17; } // the bends on a wrong road
    stepCar(c, input, road, dt); if (!o.done) traffic.collide(c, o.ai.drive.near, o.ai.drive.n);
    Object.assign(o, { i: c.i, x: c.x, z: c.z, h: c.h, y: c.y, s: c.v }); if (!o.done && c.i >= road.finish) o.done = rt;
    for (const x of course.quiz) if (c.i >= x.i + QUIZ.decide && !(o.qd ||= new Set()).has(x.i)) { o.qd.add(x.i); (o.ev ||= emptyEv()).q[x.cat][routeAt(road, x, c.i, c.lat) === x.right ? 0 : 1]++; } // computer drivers answer too
  }
  if (!racing || state !== "race") return;
  const had = car.hit; let input, near = myNear, n;
  if (auto) { input = (autoDrive ||= createRival({ corner: 0.9, brake: 0.7, top: 0.97 }))(car, road, traffic, dt, rt); near = autoDrive.near; n = autoDrive.n; }
  else input = { up: keys.up, down: keys.down, steer: (keys.right ? 1 : 0) - (keys.left ? 1 : 0) };
  if (stopping()) input = stopInput(input.steer);
  throttle = input.up ? 1 : 0; steerIn = input.steer;
  const v0 = car.v; stepCar(car, input, road, dt);
  if (!auto) n = traffic.around(rt, car.i - 8, car.i + 14, myNear);
  const k = P.siren > 0 || stopping() ? 0 : traffic.collide(car, near, n); // traffic cannot push you while you pick someone up
  if (!had && car.hit) crash(Math.min(1, Math.abs(v0) / 50)); else if (k > 0) crash(Math.min(1, k));
  playEffects(dt); bumpWait -= dt; hitOthers();
  if (road.sec[car.i] > P.sec) { P.sec = road.sec[car.i]; reachedSection(P.sec); }
  if (car.i >= road.finish) finishMe();
}

// ── camera, HUD ──
const camPos = new THREE.Vector3(), look = new THREE.Vector3(), target = new THREE.Vector3(), focus = new THREE.Vector3();
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const NET_DELAY = 200, NET_AHEAD = 250; // draw others 200 ms in the past (smooth); if samples run late, carry on along the heading for up to 250 ms
function moveOthers(dt) {
  const at2 = net ? net.now() - NET_DELAY : 0;
  for (const o of others.values()) {
    if (!o.ai && o.buf.length) { // other players: glide between the samples their browser took
      const b = o.buf, last = b[b.length - 1];
      if (at2 >= last.t) { // no newer sample yet: keep going the way they were going, then ease to a stop
        const ex = Math.min(at2 - last.t, NET_AHEAD) / 1000, run = last.s * (ex - (ex * ex) / (2 * (NET_AHEAD / 1000)) * 0.5);
        o.x = last.x - Math.sin(last.h) * run; o.z = last.z - Math.cos(last.h) * run; o.y = last.y; o.h = last.h;
      } else {
        let k = b.length - 1; while (k > 0 && b[k - 1].t > at2) k--;
        const p1 = b[k], p0 = b[Math.max(0, k - 1)], f = p1.t > p0.t ? Math.max(0, Math.min(1, (at2 - p0.t) / (p1.t - p0.t))) : 1;
        o.x = lerp(p0.x, p1.x, f); o.z = lerp(p0.z, p1.z, f); o.y = lerp(p0.y, p1.y, f); o.h = p0.h + wrapA(p1.h - p0.h) * f;
      }
      o.s = last.s; o.i = last.p; o.sc = last.sc;
      // Near you, show them where they really are now (not 200 ms back), so cars side by side don't drive into each other.
      if (racing && !o.done && Math.abs(o.i - car.i) < 30) { const lead = (NET_DELAY / 1000) * o.s; o.x -= Math.sin(o.h) * lead; o.z -= Math.cos(o.h) * lead; }
    }
    o.mesh.position.set(o.x, o.y, o.z); o.mesh.rotation.y = o.h;
  }
}
function updateView(dt, now = 0) {
  moveOthers(dt);
  const w = !racing && others.get(watch), e = w ? { x: w.x, y: w.y, z: w.z, h: w.h, v: w.s, i: Math.max(0, Math.min(N - 1, Math.round(w.i))) } : { x: car.x, y: car.y, z: car.z, h: car.h, v: car.v, i: car.i };
  carMesh.position.set(car.x, car.y, car.z); carMesh.rotation.y = car.h;
  // other players: the nearest few are drawn as their full model, the rest as a light traffic-style car in their colour; far-off cars not at all
  const seen = []; for (const o of others.values()) { o.mesh.visible = o.i > e.i - 30 && o.i < e.i + 180; if (o.mesh.visible) { o.d = Math.abs(o.i - e.i); seen.push(o); } }
  seen.sort((a, b) => a.d - b.d); const light = []; let budget = TRI_BUDGET[pipe.tier];
  seen.forEach((o, k) => { const cost = o.mesh.userData.tris || 20000, full = k === 0 || (k < FULL_CARS && (cost <= budget || (o.d < 40 && pipe.tier !== "low"))); /* the nearest few within 80 m are their real car (not on the light setting) */ if (full) budget -= cost; else light.push(o); for (const c of o.mesh.children) if (!c.isSprite) c.visible = full; });
  drawTraffic(Math.max(0, rt), e.i, light); drawPeople(dt, e.i); sparks.update(dt);
  for (const b of course.boxes) if (b.mesh?.visible) b.mesh.rotation.y = now * 0.002;
  for (const p of course.picks) p.actor?.mixer.update(dt);
  waterMat.normalMap.offset.set(now * 0.00002, now * 0.000033);
  const fx = -Math.sin(e.h), fz = -Math.cos(e.h), sp = Math.abs(e.v) / CAR.max, boosting = racing && P.boost > 0;
  if (state === "menu") { const a = now * 0.00025; target.set(e.x + Math.sin(a) * 7.5, e.y + 2.2, e.z + Math.cos(a) * 7.5); camPos.copy(target); look.set(e.x, e.y + 0.9, e.z); }
  else {
    const [back, up, ahead] = camMode === 0 ? [8.5 + sp * 1.5, 3.1, 8] : camMode === 1 ? [-0.6, 1.25, 20] : [22, 12, 6];
    target.set(e.x - fx * back, e.y + up, e.z - fz * back);
    if (camSnap) { camPos.copy(target); camSnap = false; } else camPos.lerp(target, 1 - Math.exp(-dt * (camMode === 1 ? 30 : 6)));
    look.set(e.x + fx * ahead, e.y + 1.3, e.z + fz * ahead);
  }
  shake = Math.max(0, shake - dt * 2.2);
  camera.position.copy(camPos); if (shake > 0) { camera.position.x += (Math.random() - 0.5) * shake * 0.5; camera.position.y += (Math.random() - 0.5) * shake * 0.35; }
  camera.lookAt(look);
  const fov = 62 + sp * 12 + (boosting ? 6 : 0); if (Math.abs(camera.fov - fov) > 0.1) { camera.fov = fov; camera.updateProjectionMatrix(); }
  carMesh.visible = (racing || !net || state === "menu") && !(camMode === 1 && state !== "menu" && racing);
  if (w && camMode === 1) w.mesh.visible = false;
  for (const o of others.values()) { o.tag.position.set(o.x, o.y + 2.9, o.z); o.tag.visible = state !== "menu" && o.mesh.visible && o.i > e.i - 25 && o.i < e.i + 150 && !(w === o && camMode === 1); } // names only for cars near you (about 300 m ahead), not ones far up the road
  focus.set(e.x, e.y, e.z);
  if (state === "race" && racing) { sound.drive(car.v, CAR.max, throttle, car.hit > 0 ? 0.8 : Math.abs(steerIn) * Math.max(0, sp - 0.45) * 1.6, CARS[myCar].pitch * (boosting ? 1.12 : 1)); if (traffic.inJam(car.i) && Math.random() < dt * 0.45) sound.horn(0.04 + Math.random() * 0.08, Math.random() < 0.3); }
  else if (state === "count" && racing) sound.drive(0, CAR.max, keys.up ? 0.7 : 0, 0, CARS[myCar].pitch);
  else if (w && state !== "menu") sound.drive(w.s, CAR.max, 0.6, 0, 1);

  $("time").textContent = fmt(myDone || Math.max(0, rt));
  $("speed").innerHTML = `${Math.round((Math.abs(e.v) + (boosting ? 13 : 0)) * 3.6)} <small>km/h${boosting ? " · BOOST" : ""}</small>`;
  $("togo").textContent = `${(Math.max(0, (road.finish - e.i) * 2) / 1000).toFixed(1)} km to the finish`;
  const s0 = LENGTHS[lenNow].start; $("bar").firstElementChild.style.width = $("bar2").firstElementChild.style.width = `${Math.max(0, Math.min(100, (100 * (e.i - s0)) / (road.finish - s0)))}%`;
  if ((standT -= dt) <= 0) {
    standT = 0.3; const rank = entries(), pos = rank.findIndex((r) => r.me) + 1;
    $("pos").innerHTML = pos ? `${pos}<small>/${rank.length}</small>` : `<small>watching</small>`;
    const show = rank.slice(0, standMore ? 10 : 5).map((r, k) => ({ r, k })); if (pos > show.length) show.push({ r: rank[pos - 1], k: pos - 1 }); // you are always on it
    $("stand").innerHTML = show.map(({ r, k }) => `<li${r.me ? ' class="me"' : ""}><i style="background:${esc(r.col)}"></i><span class="n">${k + 1}</span><b class="s">${esc(r.me ? "YOU" : short3(r.name))}</b><b class="f">${esc(r.name)}</b></li>`).join("");
    $("standMore").hidden = rank.length <= 5; $("standMore").textContent = standMore ? "Top 5" : `More (${Math.min(10, rank.length)})`; $("standMore").setAttribute("aria-expanded", String(standMore));
    drawPause();
    $("pts").textContent = racing || myDone ? `${P.points} pts · ${P.picked} picked up · ${P.right}/${P.asked} right` : "";
    const cut = net && room && room.endAt && (room.cutoff || room.endAt - net.now() < 120000) && (state === "race" || state === "done" || state === "count");
    $("clock").hidden = !cut;
    if (cut) { const left = Math.max(0, Math.ceil((room.endAt - net.now()) / 1000)); $("clock").textContent = `Race ends in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`; $("clock").classList.toggle("late", left <= 60); if (left <= 10 && left > 0 && left !== P.beepAt) { P.beepAt = left; sound.beep(660, 0.08); } }
    const fxs = []; if (P.boost > 0) fxs.push("🚀 Boost"); if (P.shield > 0) fxs.push(`🛡️ Shield ${Math.ceil(P.shield)}s`); if (P.siren > 0) fxs.push(`🚨 Siren ${Math.ceil(P.siren)}s`); if (P.slowT > 0) fxs.push("🐢 Slowed");
    $("fx").textContent = fxs.join(" · "); $("fx").hidden = !fxs.length;
    const qx = racing && state === "race" && course.quiz.find((x) => !x.done && x.i + QUIZ.decide >= car.i && x.i - car.i <= QUIZ.warn);
    const qbox = qx && qx.i - car.i > -SPLIT.mouth; // shows from about 500 m before the split until the roads part
    const n = qx ? qx.answers.length : 0, inside = qx && car.i >= qx.i + SPLIT.mouth, lane = !qx ? -1 : inside ? routeAt(road, qx, car.i, car.lat) : Math.max(0, Math.min(n - 1, Math.floor(((car.lat + HW[car.i]) * n) / (2 * HW[car.i]))));
    const key = qbox ? qx.i + ":" + lane + ":" + Math.round((qx.i - car.i) / 25) : "";
    if (key !== quizKey) {
      quizKey = key; $("quiz").hidden = !qbox; document.body.classList.toggle("asking", !!qbox); if (qbox) $("answer").hidden = true; // a new question always wins over the last answer
      if (qbox) $("quiz").innerHTML = `<b>Question ${course.quiz.indexOf(qx) + 1} of ${course.quiz.length} · the road splits in ${Math.max(0, Math.round(((qx.i - car.i) * 2) / 50) * 50)} m</b><p>${esc(qx.q)}</p><div class="ans">${qx.answers.map((a, k) => `<span class="${k === lane ? "on" : ""}" style="--c:${QCOL[k]}"><i>${ROUTE_ARROW[qx.routes[k]]} ${"ABCD"[k]}</i>${esc(a)}</span>`).join("")}</div><small>${qx.routes.map((r, k) => `${ROUTE_WORD[r]} for ${"ABCD"[k]}`).join(" · ")}${lane >= 0 ? ` · you are heading for ${"ABCD"[lane]}` : ""}</small>`;
    }
    const nx = !qx && racing && state === "race" && course.picks.find((p) => !p.used && p.i > car.i + 2 && p.i < car.i + 260);
    $("hint").hidden = !nx; if (nx) $("hint").textContent = stopping() ? `Picking up ${nx.name}…` : `Pick up ${nx.name} in ${Math.round(((nx.i - car.i) * 2) / 10) * 10} m · keep right, into the green lane`;
    $("jam").hidden = !(state === "race" && racing && traffic.inJam(car.i)) || !!nx || !!qx;
    if (net && !racing) drawSpec();
  }
  const si = road.sec[e.i];
  if (si !== lastSec) {
    lastSec = si; const s = sections[si];
    $("where").textContent = NAMES[s.id]; $("street").textContent = s.streets.join(" · ");
    if (state !== "menu") toast(`📍 ${NAMES[s.id]}<small>${s.streets.join(" · ")}</small>`, 2600);
  }
  if (state === "count") $("banner").innerHTML = String(Math.max(1, Math.ceil(-rt))), $("banner").classList.add("show");
  const wrong = state === "race" && racing && Math.abs(car.v) > 3 && Math.cos(car.h - headingAt(car.i)) < -0.3;
  $("wrong").style.display = wrong ? "block" : "none";
  if (!$("mapWrap").classList.contains("closed")) drawMini();
}

buildMenu(); drawSoloSet(); setupRace({ len: raceLen, set: SOLO ? soloSettings() : DEFAULT_SETTINGS }); showBest();
if (roomCode) enterRoom();
// names of the question and score categories, as set in the admin site
boot.then((d) => { if (d?.labels) Object.assign(CAT_NAMES, d.labels); });
// car names set in the admin site
boot.then((d) => { for (const [id, v] of Object.entries(d?.cars || {})) if (CARS[id]) Object.assign(CARS[id], { label: v.label, model: v.model }); buildMenu(); if (room) drawLobby(); });
function resize() { pipe.setSize(innerWidth, innerHeight); }
addEventListener("resize", resize); resize();
let last = performance.now(), hold = false;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (!hold) {
    const pz = isPaused();
    if (net && room && state !== "menu") rt = ((pz ? room.pausedAt : net.now()) - room.startAt) / 1000;
    if (!pz) { acc += dt; while (acc >= STEP) { physics(STEP); acc -= STEP; } } else acc = 0;
    if (!net && !pz && state === "race" && performance.now() - soloWall > SOLO_LIMIT() * 60000) timeUp();
    if (net && state === "race" && racing && !pz && now - sendT > 60) { sendT = now; net.send({ t: "st", x: car.x, z: car.z, h: car.h, s: car.v, p: car.i, b: P.boost > 0 ? 1 : 0, y: car.y, sc: P.points, ts: Math.round(net.now()), fr: frac() }); }
    updateView(dt, now); pipe.render(dt, focus);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
// If the graphics card drops the 3D view (too heavy for this device), don't keep racing blind: say so and reload one quality step lighter.
renderer.domElement.addEventListener("webglcontextlost", (e) => {
  e.preventDefault(); hold = true; try { sound.idle(); } catch {} for (const k in keys) keys[k] = false;
  const order = ["high", "medium", "low"], next = order[Math.min(2, order.indexOf(pipe.tier) + 1)];
  store.set("wg-quality", next);
  const d = document.createElement("div"); d.setAttribute("role", "alert");
  d.style.cssText = "position:fixed;inset:0;z-index:99;display:grid;place-items:center;background:rgba(15,23,42,.72);color:#fff;font:600 17px/1.45 system-ui,sans-serif;text-align:center;padding:24px";
  d.innerHTML = `<div style="max-width:420px"><b style="font-size:20px">The graphics stopped on this device</b><br>Reloading the game at ${next === "low" ? "the lightest" : "a lighter"} quality… You can change it later with Q.</div>`;
  document.body.append(d); setTimeout(() => location.reload(), 2500);
});
document.addEventListener("visibilitychange", () => { if (document.hidden) sound.idle(); });

// Test helpers: step the game without the animation loop (for a hidden browser pane).
window.lofi = {
  road, adCount, boards, chevrons, buildings: blds.length, landmarks, people: people.length, renderer, pipe, P, scene, camera,
  get traffic() { return traffic; }, get course() { return course; }, get others() { return others; }, get net() { return net; }, get room() { return room; }, get racing() { return racing; },
  get car() { return car; }, get state() { return state; }, get time() { return rt; }, get music() { return music; },
  start: startSolo, set auto(v) { auto = v; }, set hold(v) { hold = v; },
  sim(seconds) { for (let k = 0; k < Math.round(seconds / STEP); k++) physics(STEP); camSnap = true; updateView(0.1, performance.now()); pipe.render(0.016, focus); return { i: car.i, t: +rt.toFixed(1), state, v: +car.v.toFixed(1) }; },
  jump(i) { place(car, i, 0); car.v = 20; camSnap = true; },
  cam(m) { camMode = m; camSnap = true; },
};

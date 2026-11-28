// Cars: the catalogue, downloaded 3D models where we have them, and shaped stand-ins (also used for traffic).
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// Players' cars. `body` is the stand-in shape until /models/<id>.glb exists. pitch = engine note.
export const CARS = {
  prado: { label: "Land Cruiser Prado", model: "Land Cruiser Prado 70th Anniversary", color: "#0c0d10", body: "suv", pitch: 0.82 },
  lexus: { label: "Lexus RX 350", model: "Lexus RX 350", color: "#c9ccd1", body: "suv", pitch: 0.9 },
  audi: { label: "Audi R8", model: "Audi R8", color: "#1d4ed8", body: "sports", pitch: 1.3 },
  lambo: { label: "Lamborghini", model: "Lamborghini Aventador", color: "#f2b90f", body: "sports", pitch: 1.35 },
  suv: { label: "Range Rover", model: "Range Rover", color: "#6b4a2e", body: "suv", pitch: 0.85 },
  pickup: { label: "Toyota Hilux", model: "Toyota Hilux pickup", color: "#7c2d12", body: "pickup", pitch: 0.78 },
};
export const DEFAULT_CAR = "audi";

// Side profiles (x: back −, front +; y up). L/W in metres. body = painted lower shell, cab = glass house.
const SHAPES = {
  sedan: { L: 4.85, W: 1.84, r: 0.34, axle: 1.42, body: [[-2.42, 0.3], [-2.42, 0.88], [-2.2, 0.98], [-1.5, 1.0], [1.2, 0.93], [2.25, 0.76], [2.42, 0.6], [2.42, 0.3]], cab: [[-1.75, 0.96], [-1.05, 1.42], [0.25, 1.44], [1.2, 0.92]] },
  suv: { L: 4.9, W: 1.92, r: 0.4, axle: 1.42, body: [[-2.45, 0.38], [-2.45, 1.1], [-2.3, 1.18], [1.3, 1.14], [2.3, 1.02], [2.45, 0.85], [2.45, 0.38]], cab: [[-2.38, 1.14], [-2.2, 1.8], [0.45, 1.82], [1.3, 1.12]] },
  sports: { L: 4.5, W: 1.96, r: 0.35, axle: 1.32, body: [[-2.25, 0.22], [-2.25, 0.82], [-1.7, 0.94], [-0.2, 0.86], [1.5, 0.66], [2.2, 0.5], [2.25, 0.22]], cab: [[-1.6, 0.9], [-0.75, 1.2], [0.05, 1.2], [0.95, 0.74]] },
  pickup: { L: 5.3, W: 1.95, r: 0.42, axle: 1.65, body: [[-2.65, 0.42], [-2.65, 1.18], [1.55, 1.16], [2.5, 1.04], [2.65, 0.85], [2.65, 0.42]], cab: [[-0.55, 1.14], [-0.45, 1.86], [0.85, 1.86], [1.55, 1.14]] },
  danfo: { L: 4.5, W: 1.78, r: 0.33, axle: 1.3, body: [[-2.25, 0.36], [-2.25, 2.0], [-2.1, 2.08], [1.7, 2.08], [2.12, 1.3], [2.25, 1.1], [2.25, 0.36]], bus: [0.42, 1.3, 0.62] },
  keke: { L: 2.7, W: 1.32, r: 0.22, axle: 0.85, body: [[-1.35, 0.26], [-1.35, 1.0], [0.55, 1.0], [1.2, 0.82], [1.35, 0.5], [1.35, 0.26]], cab: [[-1.33, 0.98], [-1.28, 1.74], [0.45, 1.74], [0.9, 0.98]] },
  bus: { L: 10.5, W: 2.5, r: 0.5, axle: 3.2, body: [[-5.25, 0.42], [-5.25, 3.0], [-5.1, 3.1], [5, 3.1], [5.25, 2.6], [5.25, 0.42]], bus: [0.6, 1.45, 1.05] },
  truck: { L: 7.6, W: 2.4, r: 0.5, axle: 2.5, body: [[-3.8, 0.9], [-3.8, 1.1], [3.75, 1.1], [3.8, 0.55], [1.9, 0.55], [1.9, 0.9]], box: true },
};
const C = { paint: [1, 1, 1], glass: [0.035, 0.05, 0.065], dark: [0.02, 0.02, 0.022], chrome: [0.6, 0.62, 0.65], head: [1, 0.96, 0.82], tail: [0.75, 0.03, 0.03], stripe: [0.02, 0.02, 0.02], cargo: [0.82, 0.83, 0.85] };

function prof(pts, width, bevel = 0.07) {
  const s = new THREE.Shape(); pts.forEach(([x, y], k) => (k ? s.lineTo(x, y) : s.moveTo(x, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: width - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 1 });
  g.translate(0, 0, -(width - 2 * bevel) / 2); g.rotateY(Math.PI / 2); return g; // front faces −z
}
const bx = (w, h, l, x, y, z) => new THREE.BoxGeometry(w, h, l).translate(x, y, z);
// Parts of one vehicle: [[geometry, material key], ...]. Front is −z.
function parts(kind) {
  const S = SHAPES[kind], out = [], f = -S.L / 2, add = (g, m) => out.push([g, m]);
  add(prof(S.body, S.W), "paint");
  if (S.cab) { add(prof(S.cab, S.W * 0.88, 0.05), kind === "keke" ? "dark" : "glass"); const xs = S.cab.map((p) => p[0]), top = Math.max(...S.cab.map((p) => p[1])); add(bx(S.W * 0.84, 0.07, (xs[2] - xs[1]) + 0.25, 0, top + 0.03, -(xs[1] + xs[2]) / 2), "paint"); }
  if (S.bus) { // window band, windscreen and two black danfo stripes
    const [inset, y0, h] = S.bus;
    for (const s of [-1, 1]) add(bx(0.04, h, S.L * 0.78, s * (S.W / 2 + 0.005), y0 + h / 2, 0.2), "glass");
    add(bx(S.W * 0.86, h, 0.04, 0, y0 + h / 2 + 0.02, f + inset * 0.55).rotateX(0), "glass");
    add(bx(S.W * 0.8, h * 0.8, 0.04, 0, y0 + h / 2, -f + 0.005), "glass");
    if (kind === "danfo") { for (const s of [-1, 1]) for (const y of [0.98, 0.8]) add(bx(0.03, 0.09, S.L * 0.94, s * (S.W / 2 + 0.012), y, 0), "stripe"); add(bx(S.W * 0.9, 0.06, S.L * 0.55, 0, 2.16, 0.3), "dark"); }
  }
  if (S.box) { add(bx(S.W, 2.5, S.L * 0.68, 0, 2.4, S.L * 0.14), "cargo"); add(prof([[1.95, 0.6], [1.95, 2.3], [3.3, 2.3], [3.75, 1.5], [3.8, 0.6]], S.W * 0.96), "paint"); add(bx(S.W * 0.85, 0.75, 0.05, 0, 1.75, f + 0.22), "glass"); }
  if (kind === "pickup") add(bx(S.W * 0.84, 0.06, 1.95, 0, 1.2, 1.6), "dark");
  // wheels (keke: one front wheel)
  const wy = S.r, wx = S.W / 2 - 0.13, spots = kind === "keke" ? [[0, -S.axle], [-wx, S.axle], [wx, S.axle]] : [[-wx, -S.axle], [wx, -S.axle], [-wx, S.axle], [wx, S.axle]];
  for (const [x, z] of spots) {
    add(new THREE.CylinderGeometry(S.r, S.r, 0.26, 18).rotateZ(Math.PI / 2).translate(x, wy, z), "dark");
    add(new THREE.CylinderGeometry(S.r * 0.62, S.r * 0.62, 0.27, 10).rotateZ(Math.PI / 2).translate(x, wy, z), "chrome");
  }
  // lights, grille, bumpers
  const hy = kind === "bus" ? 0.95 : S.body[S.body.length - 1][1] + (kind === "danfo" ? 0.5 : 0.36);
  for (const s of [-1, 1]) { add(bx(S.W * 0.2, 0.14, 0.06, s * S.W * 0.33, hy, f - 0.04), "head"); add(bx(S.W * 0.2, 0.13, 0.06, s * S.W * 0.33, hy + 0.08, -f + 0.04), "tail"); }
  add(bx(S.W * 0.36, 0.15, 0.05, 0, hy - 0.02, f - 0.045), "dark");
  add(bx(S.W * 0.96, 0.16, 0.1, 0, S.body[0][1] + 0.12, f - 0.04), "dark"); add(bx(S.W * 0.96, 0.16, 0.1, 0, S.body[0][1] + 0.12, -f + 0.04), "dark");
  return out;
}
const flat = (g) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute("uv"); return n; };

// One geometry with baked colours, for drawing lots of traffic in a single call. White paint takes the instance colour.
export function trafficGeometry(kind) {
  const gs = parts(kind).map(([g, m]) => { const n = flat(g), c = C[m], a = new Float32Array(n.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) a.set(c, i); n.setAttribute("color", new THREE.BufferAttribute(a, 3)); return n; });
  return mergeGeometries(gs);
}
export const dims = (kind) => ({ len: SHAPES[kind].L, wid: SHAPES[kind].W });

const MATS = {
  glass: new THREE.MeshPhysicalMaterial({ color: "#0b1117", roughness: 0.04, metalness: 0.9, envMapIntensity: 1.4 }),
  dark: new THREE.MeshStandardMaterial({ color: "#0a0a0b", roughness: 0.85 }),
  chrome: new THREE.MeshStandardMaterial({ color: "#cfd3d8", roughness: 0.15, metalness: 1 }),
  head: new THREE.MeshStandardMaterial({ color: "#fff", emissive: "#fff3d0", emissiveIntensity: 2.5 }),
  tail: new THREE.MeshStandardMaterial({ color: "#500", emissive: "#ff1a1a", emissiveIntensity: 1.6 }),
  stripe: new THREE.MeshStandardMaterial({ color: "#050505", roughness: 0.6 }),
  cargo: new THREE.MeshStandardMaterial({ color: "#d1d5db", roughness: 0.6 }),
};
export const paintMaterial = (color) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.42, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.25 });
function standIn(kind, color) {
  const g = new THREE.Group(), by = {};
  for (const [geo, m] of parts(kind)) (by[m] ||= []).push(flat(geo));
  for (const m in by) { const mesh = new THREE.Mesh(mergeGeometries(by[m]), m === "paint" ? paintMaterial(color) : MATS[m]); mesh.castShadow = m === "paint" || m === "glass" || m === "cargo"; g.add(mesh); }
  return g;
}

// Downloaded models. /models/manifest.json: { id: { file, rot (turns of 90°), paint: "regex on material name" } }
let manifest = null; const cache = new Map();
export const modelFor = (id) => model(id);
const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
async function model(id) {
  manifest ||= fetch("/models/manifest.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const cfg = (await manifest)[id]; if (!cfg) return null;
  if (!cache.has(cfg.file)) cache.set(cfg.file, gltf.loadAsync(`/models/${cfg.file}`).then((g) => {
    const inner = g.scene, root = new THREE.Group(), wrap = new THREE.Group(); root.add(inner); wrap.add(root); wrap.updateMatrixWorld(true);
    if (cfg.hide) { const re = new RegExp(cfg.hide, "i"), out = []; root.traverse((o) => { if (o.isMesh && re.test(o.material.name)) out.push(o); }); out.forEach((o) => o.removeFromParent()); } // ground planes and the like
    if (cfg.dark) { const re = new RegExp(cfg.dark, "i"); inner.traverse((o) => { if (o.isMesh && re.test(o.material.name)) { o.material.color.set("#101012"); o.material.emissive?.set("#000"); } }); } // parts the source left unpainted
    if (cfg.wheels) { // some models ship one wheel at the origin: copy it to the four corners
      const re = new RegExp(cfg.wheels.match, "i"), W = new THREE.Group(), parts = []; root.traverse((o) => { if (o.isMesh && re.test(o.material.name)) parts.push(o); });
      for (const o of parts) { const m = new THREE.Mesh(o.geometry, o.material); m.applyMatrix4(o.matrixWorld); W.add(m); o.removeFromParent(); }
      for (const [x, y, z] of cfg.wheels.at) { const c = W.clone(); c.position.set(x, y, z); if (x < 0) c.rotation.y = Math.PI; root.add(c); }
      wrap.updateMatrixWorld(true);
    }
    let box = new THREE.Box3().setFromObject(wrap), size = box.getSize(new THREE.Vector3());
    root.rotation.y = (size.x > size.z ? Math.PI / 2 : 0) + (cfg.flip ? Math.PI : 0); wrap.updateMatrixWorld(true); // longest side becomes the length; flip turns it to face forward
    box = new THREE.Box3().setFromObject(wrap); size = box.getSize(new THREE.Vector3()); const k = (cfg.len || 4.7) / size.z;
    root.scale.multiplyScalar(k); root.position.set(-(box.min.x + box.max.x) / 2 * k, -box.min.y * k, -(box.min.z + box.max.z) / 2 * k);
    if (cfg.makeWheels) { // model came without wheels: build four (tyre, rim, hub) at the given places, in metres, front is −z
      const [r, w] = cfg.makeWheels.size, tyre = new THREE.Mesh(new THREE.TorusGeometry(r * 0.72, r * 0.28, 10, 24).rotateY(Math.PI / 2).scale(w / (r * 0.56), 1, 1), MATS.dark);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.56, r * 0.56, w * 0.7, 20).rotateZ(Math.PI / 2), MATS.chrome), hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.2, r * 0.3, w * 0.9, 10).rotateZ(Math.PI / 2), MATS.dark);
      for (const [x, z] of cfg.makeWheels.at) { const g2 = new THREE.Group(); g2.add(tyre.clone(), rim.clone(), hub.clone()); g2.position.set(x, r, z); wrap.add(g2); }
    }
    // heavy models don't draw themselves into the shadow map: a hidden box of the same size casts the shadow instead
    let tris = 0; wrap.traverse((o) => { if (o.isMesh) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
    const heavy = tris > 90000; wrap.traverse((o) => { if (o.isMesh) { o.castShadow = !heavy; o.frustumCulled = false; } });
    if (heavy) { const L = cfg.len || 4.7, H = size.y * k, W = size.x * k, proxy = new THREE.Mesh(new THREE.BoxGeometry(W * 0.92, H * 0.72, L * 0.94).translate(0, H * 0.5, 0), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })); proxy.castShadow = true; wrap.add(proxy); }
    wrap.userData.tris = Math.round(tris);
    return { wrap, cfg };
  }).catch(() => null));
  return cache.get(cfg.file);
}
// A car to put in the scene right away: the stand-in shows first and the real model swaps in when it has loaded.
// ── traffic and people from the free model kit ──
// kind: [file, length m, paint material (takes the vehicle colour), flip]
export const KIT = {
  danfo: ["kit/minibus.glb", 4.7, "^FFFFFF$", false], taxi: ["kit/taxi.glb", 4.5, "^Yellow$", false], suv: ["kit/suv.glb", 4.7, "^White$", false],
  car1: ["kit/car1.glb", 4.5, "^Blue$", false], car2: ["kit/car2.glb", 4.2, "^LightBlue$", false], pickup: ["kit/pickup.glb", 5.2, null, false],
  bus: ["kit/bus.glb", 10.5, null, false], truck: ["kit/truck.glb", 6.8, null, false], van: ["kit/van.glb", 4.9, null, false],
};
const tMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.35, envMapIntensity: 1.1 });
// Returns the parts to draw one kind of vehicle many times: [{ geometry, material }], sized in metres, front at −z, wheels on y = 0.
export async function kitParts(kind) {
  const [file, len, paint, flip] = KIT[kind], g = await gltf.loadAsync(`/models/${file}`), root = g.scene; root.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(root), size = box.getSize(new THREE.Vector3());
  const fix = new THREE.Matrix4().makeRotationY((size.x > size.z ? Math.PI / 2 : 0) + (flip ? Math.PI : 0)); root.applyMatrix4(fix); root.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(root); size = box.getSize(new THREE.Vector3()); const k = len / size.z;
  // models with headlights tell us which end is the front: turn them round if the lights are at the back
  let hz = 0, hn = 0; const mid = (box.min.z + box.max.z) / 2; root.traverse((o) => { if (o.isMesh && /headlight/i.test(o.material.name)) { const b = new THREE.Box3().setFromObject(o); hz += (b.min.z + b.max.z) / 2 - mid; hn++; } });
  const turn = hn && hz / hn > 0 ? new THREE.Matrix4().makeRotationY(Math.PI) : new THREE.Matrix4();
  const norm = turn.multiply(new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2)));
  const plain = [], textured = new Map(), re = paint ? new RegExp(paint, "i") : null;
  root.traverse((o) => {
    if (!o.isMesh) return; const geo = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(norm, o.matrixWorld)), m = o.material;
    if (m.map) { for (const a of Object.keys(geo.attributes)) if (!["position", "normal", "uv"].includes(a)) geo.deleteAttribute(a); (textured.get(m) || textured.set(m, []).get(m)).push(geo.index ? geo.toNonIndexed() : geo); return; }
    const n = geo.index ? geo.toNonIndexed() : geo; for (const a of Object.keys(n.attributes)) if (!["position", "normal"].includes(a)) n.deleteAttribute(a);
    const c = re && re.test(m.name) ? [1, 1, 1] : m.emissive && m.emissive.r + m.emissive.g > 0.5 ? [1, 0.95, 0.8] : [m.color.r, m.color.g, m.color.b], col = new Float32Array(n.attributes.position.count * 3);
    for (let i = 0; i < col.length; i += 3) col.set(c, i); n.setAttribute("color", new THREE.BufferAttribute(col, 3)); plain.push(n);
  });
  if (kind === "danfo") for (const sgn of [-1, 1]) for (const y of [0.95, 0.78]) { const st = new THREE.BoxGeometry(0.03, 0.08, len * 0.9).translate(sgn * (size.x * k / 2 + 0.005), y, 0).toNonIndexed(); st.deleteAttribute("uv"); st.setAttribute("color", new THREE.BufferAttribute(new Float32Array(st.attributes.position.count * 3).fill(0.02), 3)); plain.push(st); }
  const parts = []; if (plain.length) parts.push({ geometry: mergeGeometries(plain), material: tMat, tint: !!paint });
  for (const [m, list] of textured) parts.push({ geometry: mergeGeometries(list), material: new THREE.MeshStandardMaterial({ map: m.map, roughness: 0.5, metalness: 0.15 }), tint: false });
  return { parts, wid: size.x * k, len };
}
// An animated person (walks, waves or stands). Returns { object, mixer, play(name) }.
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
const PEOPLE = { man: "kit/man.glb", woman: "kit/woman.glb", woman2: "kit/woman2.glb" }, peopleCache = new Map();
export async function person(kind) {
  if (!peopleCache.has(kind)) peopleCache.set(kind, gltf.loadAsync(`/models/${PEOPLE[kind]}`));
  const g = await peopleCache.get(kind), object = cloneSkinned(g.scene), box = new THREE.Box3().setFromObject(g.scene), h = box.max.y - box.min.y || 1;
  const wrap = new THREE.Group(); object.scale.multiplyScalar(1.72 / h); wrap.add(object); wrap.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
  const mixer = new THREE.AnimationMixer(object); let cur = null;
  const play = (name) => { const clip = g.animations.find((a) => new RegExp(name + "$", "i").test(a.name)) || g.animations.find((a) => /idle/i.test(a.name)); if (!clip) return; const act = mixer.clipAction(clip); if (cur && cur !== act) cur.fadeOut(0.25); act.reset().fadeIn(0.25).play(); cur = act; };
  return { object: wrap, mixer, play };
}

export function createCar(id, color) {
  const spec = CARS[id] || CARS[DEFAULT_CAR], car = new THREE.Group();
  let body = standIn(spec.body, color || spec.color); car.add(body); car.userData.spec = spec;
  model(id).then((m) => {
    if (!m) return; const inst = m.wrap.clone(true);
    if (m.cfg.paint) { const re = new RegExp(m.cfg.paint, "i"), done = new Map(); inst.traverse((o) => { if (o.isMesh && re.test(o.material.name)) { if (!done.has(o.material)) { const c = o.material.clone(); c.color.set(color || spec.color); c.map = null; done.set(o.material, c); } o.material = done.get(o.material); } }); }
    car.remove(body); car.add(inst); car.userData.real = true; car.userData.tris = m.wrap.userData.tris;
  });
  return car;
}

// Driver's name floating above a car
export function nameTag(text, color = "#2563eb") {
  const cv = document.createElement("canvas"); cv.width = 512; cv.height = 96; const g = cv.getContext("2d");
  g.font = "800 46px system-ui, sans-serif"; const w = Math.min(500, g.measureText(text).width + 56);
  g.fillStyle = "rgba(15,23,42,.82)"; g.beginPath(); g.roundRect((512 - w) / 2, 10, w, 76, 38); g.fill();
  g.fillStyle = color; g.beginPath(); g.arc((512 - w) / 2 + 30, 48, 11, 0, 7); g.fill();
  g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, 256 + 14, 50, 420);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false, fog: false })); s.scale.set(3.8, 0.71, 1); s.position.y = 2.7; s.renderOrder = 5; return s;
}

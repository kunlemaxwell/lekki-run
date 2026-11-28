// Shared high-fidelity layer: lighting from a real sky, shadows, post-processing, PBR textures, sound and crash effects.
import * as THREE from "three";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
// Very shiny spots can be brighter than the half-float picture can hold (Inf), and some Windows graphics cards turn that into NaN.
// The glow (bloom) blurs one such pixel into a big black block over the screen, so clean the picture before the glow.
const CleanShader = { uniforms: { tDiffuse: { value: null } }, vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: "uniform sampler2D tDiffuse; varying vec2 vUv; float ok(float v){ return (v >= 0.0 && v <= 60.0) ? v : (v > 60.0 ? 60.0 : 0.0); } void main(){ vec4 c = texture2D(tDiffuse, vUv); gl_FragColor = vec4(ok(c.r), ok(c.g), ok(c.b), 1.0); }" };

const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
export const TIERS = { high: { pr: 1.5, shadow: 2048, post: true, msaa: 4 }, medium: { pr: 1.25, shadow: 1024, post: true, msaa: 0 }, low: { pr: 1, shadow: 0, post: false, msaa: 0 } };
const ORDER = ["high", "medium", "low"];

// ── renderer pipeline ──
export function createPipeline(renderer, scene, camera) {
  renderer.toneMapping = THREE.NeutralToneMapping; // keeps billboard and brand colours true
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  scene.background = new THREE.Color("#a9c8e8");
  scene.fog = new THREE.Fog("#c9d8e6", 350, 2200);
  scene.add(new THREE.HemisphereLight("#dbeafe", "#8a8572", 0.5)); // only until the sky has loaded
  const hemi = scene.children[scene.children.length - 1];
  const sun = new THREE.DirectionalLight("#fff1dc", 3.2);
  const sunDir = new THREE.Vector3(0.45, 0.6, 0.35).normalize();
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.06;
  const sc = sun.shadow.camera; sc.left = sc.bottom = -90; sc.right = sc.top = 90; sc.near = 10; sc.far = 600;
  scene.add(sun, sun.target);

  const phone = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches; // phones and tablets start on the light setting
  let tier = TIERS[store.get("wg-quality")] ? store.get("wg-quality") : phone ? "low" : "high", auto = !store.get("wg-quality");
  let composer = null, bloom = null, w = 1, h = 1;
  function apply() {
    const q = TIERS[tier];
    renderer.setPixelRatio(Math.min(q.pr, devicePixelRatio || 1));
    const near = tier === "low"; camera.far = near ? 1300 : 3000; scene.fog.near = near ? 220 : 350; scene.fog.far = near ? 1250 : 2200; // the light setting draws less of the far distance
    renderer.shadowMap.enabled = q.shadow > 0; sun.castShadow = q.shadow > 0;
    if (q.shadow) { sun.shadow.mapSize.set(q.shadow, q.shadow); sun.shadow.map?.dispose(); sun.shadow.map = null; }
    composer?.dispose(); composer = null;
    if (q.post) {
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: q.msaa });
      composer = new EffectComposer(renderer, rt);
      composer.addPass(new RenderPass(scene, camera)); composer.addPass(new ShaderPass(CleanShader));
      bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.14, 0.5, 1.0);
      composer.addPass(bloom); composer.addPass(new OutputPass());
    }
    scene.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
    setSize(w, h);
  }
  function setSize(W, H) {
    w = W; h = H; renderer.setSize(W, H, false);
    composer?.setPixelRatio(renderer.getPixelRatio()); composer?.setSize(W, H);
    camera.aspect = W / H; camera.updateProjectionMatrix();
  }
  // real sky: lights the scene, shows in reflections, and gives us the sun's direction
  new RGBELoader().load("/hifi/tex/sky.hdr", (tex) => {
    tex.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = tex; scene.background = tex; scene.backgroundIntensity = 0.9; scene.environmentIntensity = 0.9;
    scene.remove(hemi);
    const { data, width, height } = tex.image, H = THREE.DataUtils.fromHalfFloat; let best = 0, bi = 0; // half-float works on phones too
    for (let i = 0; i < data.length; i += 4 * 7) { const l = H(data[i]) + H(data[i + 1]) + H(data[i + 2]); if (l > best) { best = l; bi = i >> 2; } }
    const u = ((bi % width) + 0.5) / width, v = 1 - (Math.floor(bi / width) + 0.5) / height;
    const lat = (v - 0.5) * Math.PI, a = (u - 0.5) * 2 * Math.PI;
    if (lat > 0.12) sunDir.set(Math.cos(a) * Math.cos(lat), Math.sin(lat), Math.sin(a) * Math.cos(lat)).normalize();
  });
  // step quality down when frames are slow (unless the player picked a level)
  let slow = 0, frames = 0;
  function render(dt, focus) {
    if (focus) { sun.target.position.copy(focus); sun.position.copy(focus).addScaledVector(sunDir, 260); }
    if (composer) composer.render(dt); else renderer.render(scene, camera);
    if (auto && ++frames > 90) { slow = dt > 0.03 ? slow + 1 : Math.max(0, slow - 2); if (slow > 100 && tier !== "low") { tier = ORDER[ORDER.indexOf(tier) + 1]; slow = 0; frames = 0; apply(); api.onTier?.(tier); } }
  }
  const api = {
    render, setSize, sun, sunDir, get tier() { return tier; }, get composer() { return composer; },
    setTier(t) { tier = t; auto = false; store.set("wg-quality", t); frames = 0; apply(); api.onTier?.(tier); },
    nextTier() { api.setTier(ORDER[(ORDER.indexOf(tier) + 1) % 3]); },
  };
  apply();
  return api;
}

// ── textures ──
const loader = new THREE.TextureLoader();
function tiled(url, srgb, rx, ry) {
  const t = loader.load(url); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function asphaltMaterial(tint = "#8e9197") {
  return new THREE.MeshStandardMaterial({
    color: tint, map: tiled("/hifi/tex/asphalt_diff.jpg", true, 1, 1), normalMap: tiled("/hifi/tex/asphalt_nor_gl.jpg", false, 1, 1),
    roughnessMap: tiled("/hifi/tex/asphalt_rough.jpg", false, 1, 1), roughness: 1, side: THREE.DoubleSide,
  });
}
export function canvasTex(w, h, draw, { srgb = true, repeat = true } = {}) {
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h; draw(cv.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(cv); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
let seed = 99; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function speckle(g, w, h, n, cols, max = 3) { for (let k = 0; k < n; k++) { g.fillStyle = cols[k % cols.length]; g.globalAlpha = 0.15 + rnd() * 0.3; g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * max, 1 + rnd() * max); } g.globalAlpha = 1; }
export const groundTex = (base, cols) => canvasTex(256, 256, (g, w, h) => { g.fillStyle = base; g.fillRect(0, 0, w, h); speckle(g, w, h, 2600, cols, 5); });
export const pavingTex = () => canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = "#b9b4aa"; g.fillRect(0, 0, w, h); speckle(g, w, h, 1500, ["#a8a297", "#c9c5bc", "#9a958b"]);
  g.strokeStyle = "rgba(70,66,60,.55)"; g.lineWidth = 2;
  for (let a = 0; a <= w; a += 64) for (let b = 0; b <= h; b += 32) g.strokeRect(a + ((b / 32) % 2 ? 32 : 0) - 64, b, 64, 32);
});
// water: a tiling normal map made from summed sine ripples
export function waterMaterial() {
  const n = canvasTex(256, 256, (g, w, h) => {
    const im = g.createImageData(w, h), W = [[3, 1, 0], [1, 4, 1.3], [5, 2, 2.1], [2, 7, 0.7], [8, 3, 4], [6, 9, 5]];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let dx = 0, dy = 0;
      for (const [a, b, p] of W) { const c = Math.cos((2 * Math.PI * (a * x + b * y)) / w + p) / Math.hypot(a, b); dx += c * a; dy += c * b; }
      const k = (y * w + x) * 4; im.data[k] = 128 + dx * 22; im.data[k + 1] = 128 + dy * 22; im.data[k + 2] = 255; im.data[k + 3] = 255;
    }
    g.putImageData(im, 0, 0);
  }, { srgb: false });
  n.repeat.set(2600, 2600);
  return new THREE.MeshPhysicalMaterial({ color: "#1f5a6e", roughness: 0.12, metalness: 0.35, normalMap: n, normalScale: new THREE.Vector2(0.4, 0.4), envMapIntensity: 1.3 });
}
// Building fronts. One tile is 4 bays by 4 floors (12 m by 13 m). Returns the colour map and a map that makes windows glossy.
export function facade(style) {
  const S = 512, c = S / 4;
  const pair = (drawCol, drawOrm) => ({ map: canvasTex(S, S, drawCol), orm: canvasTex(S, S, drawOrm, { srgb: false }) });
  const cells = (fn) => { for (let fy = 0; fy < 4; fy++) for (let bx = 0; bx < 4; bx++) fn(bx * c, fy * c, bx, fy); };
  const glass = (g, x, y, w, h, tone) => {
    const gr = g.createLinearGradient(x, y, x, y + h); gr.addColorStop(0, tone[0]); gr.addColorStop(1, tone[1]); g.fillStyle = gr; g.fillRect(x, y, w, h);
    if (rnd() < 0.35) { g.fillStyle = "rgba(230,225,200,.5)"; g.fillRect(x + 2, y + 2, w - 4, h * (0.3 + rnd() * 0.5)); } // blinds
  };
  const streaks = (g, n) => { for (let k = 0; k < n; k++) { const x = rnd() * S, y = rnd() * S; const gr = g.createLinearGradient(0, y, 0, y + 60); gr.addColorStop(0, "rgba(60,50,40,.22)"); gr.addColorStop(1, "rgba(60,50,40,0)"); g.fillStyle = gr; g.fillRect(x, y, 3 + rnd() * 6, 60); } };
  const ormBase = (g, rough = 215) => { g.fillStyle = `rgb(0,${rough},0)`; g.fillRect(0, 0, S, S); };
  const WIN = "rgb(0,22,235)";
  if (style === "glass") return pair((g) => {
    g.fillStyle = "#31475a"; g.fillRect(0, 0, S, S);
    cells((x, y) => { for (let k = 0; k < 2; k++) { const t = 40 + rnd() * 50; glass(g, x + 3 + k * c / 2, y + 3, c / 2 - 6, c - 6, [`rgb(${t},${t + 45},${t + 75})`, `rgb(${t - 20},${t + 15},${t + 45})`]); } g.fillStyle = "#1c2a36"; g.fillRect(x, y + c - 14, c, 14); });
  }, (g) => { g.fillStyle = WIN; g.fillRect(0, 0, S, S); g.fillStyle = "rgb(0,120,120)"; cells((x, y) => g.fillRect(x, y + c - 14, c, 14)); });
  if (style === "tower") return pair((g) => {
    g.fillStyle = "#d9d5cb"; g.fillRect(0, 0, S, S); speckle(g, S, S, 2500, ["#c9c4b8", "#e6e2d8"]); streaks(g, 26);
    cells((x, y) => { glass(g, x + 14, y + 26, c - 28, c - 52, ["#27435c", "#3d647f"]); g.fillStyle = "#8d887c"; g.fillRect(x + 10, y + c - 26, c - 20, 6); g.fillStyle = "rgba(0,0,0,.18)"; g.fillRect(x + 14, y + 26, c - 28, 5); });
  }, (g) => { ormBase(g); g.fillStyle = WIN; cells((x, y) => g.fillRect(x + 14, y + 26, c - 28, c - 52)); });
  // "home": painted Lekki blocks with balconies, bars on the windows and the odd air conditioner
  return pair((g) => {
    g.fillStyle = "#f1ede4"; g.fillRect(0, 0, S, S); speckle(g, S, S, 2200, ["#e2ddd0", "#f7f4ee"]); streaks(g, 34);
    cells((x, y, bx, fy) => {
      g.fillStyle = "rgba(0,0,0,.10)"; g.fillRect(x, y + c - 8, c, 8);
      const wx = x + 26, wy = y + 30, ww = c - 52, wh = c - 66;
      g.fillStyle = "#f8f8f6"; g.fillRect(wx - 5, wy - 5, ww + 10, wh + 10); glass(g, wx, wy, ww, wh, ["#22313f", "#3b5468"]);
      g.strokeStyle = "rgba(245,245,240,.9)"; g.lineWidth = 2; for (let k = 1; k < 4; k++) { g.beginPath(); g.moveTo(wx + (k * ww) / 4, wy); g.lineTo(wx + (k * ww) / 4, wy + wh); g.stroke(); }
      if ((bx + fy) % 2 === 0) { g.fillStyle = "#5b6470"; g.fillRect(x + 8, y + c - 38, c - 16, 4); g.strokeStyle = "#5b6470"; for (let k = 0; k < 9; k++) { g.beginPath(); g.moveTo(x + 10 + k * 13, y + c - 38); g.lineTo(x + 10 + k * 13, y + c - 10); g.stroke(); } g.fillStyle = "#cfcabf"; g.fillRect(x + 4, y + c - 12, c - 8, 6); }
      else if (rnd() < 0.6) { g.fillStyle = "#dcdcdc"; g.fillRect(x + c - 30, y + c - 30, 22, 15); g.fillStyle = "#8a8a8a"; g.fillRect(x + c - 27, y + c - 27, 16, 9); }
    });
  }, (g) => { ormBase(g, 230); g.fillStyle = WIN; cells((x, y) => g.fillRect(x + 26, y + 30, c - 52, c - 66)); });
}

// ── sound: engine, wind, tyres, crashes and horns, all synthesised (no files) ──
export class Sound {
  constructor() { this.muted = store.get("wg-mute") === "1"; this.ctx = null; const v = parseFloat(store.get("wg-vol-sfx")); this.vol = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1; }
  level() { return this.muted ? 0 : 0.9 * this.vol * (this.cap ?? 1); }
  setCap(c) { this.cap = Math.max(0, Math.min(1, c)); if (this.out) this.out.gain.setTargetAtTime(this.level(), this.ctx.currentTime, 0.05); } // the organiser's level for this race
  setVolume(v) { this.vol = Math.max(0, Math.min(1, v)); store.set("wg-vol-sfx", String(this.vol)); if (this.out) this.out.gain.setTargetAtTime(this.level(), this.ctx.currentTime, 0.05); }
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = (this.ctx = new AC()), out = (this.out = c.createGain());
    const comp = c.createDynamicsCompressor(); out.connect(comp).connect(c.destination); out.gain.value = this.level();
    const nb = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = nb;
    // engine: two detuned saws and a sub, shaped, through a filter that opens with throttle
    const shaper = c.createWaveShaper(), curve = new Float32Array(256); for (let i = 0; i < 256; i++) { const x = i / 128 - 1; curve[i] = Math.tanh(3 * x); } shaper.curve = curve;
    this.eLp = c.createBiquadFilter(); this.eLp.type = "lowpass"; this.eLp.Q.value = 1.2; this.eGain = c.createGain(); this.eGain.gain.value = 0;
    this.osc = [["sawtooth", 1, 0.5], ["sawtooth", 1.007, 0.35], ["square", 0.5, 0.5], ["triangle", 2, 0.15]].map(([type, mul, g]) => { const o = c.createOscillator(), gn = c.createGain(); o.type = type; gn.gain.value = g; o.connect(gn).connect(shaper); o.start(); return { o, mul }; });
    shaper.connect(this.eLp).connect(this.eGain).connect(out);
    const loop = (type, f, q) => { const s = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain(); s.buffer = nb; s.loop = true; bp.type = type; bp.frequency.value = f; bp.Q.value = q; g.gain.value = 0; s.connect(bp).connect(g).connect(out); s.start(); return { g, bp }; };
    this.wind = loop("bandpass", 500, 0.6); this.skidN = loop("bandpass", 1900, 5);
  }
  setMuted(m) { this.muted = m; store.set("wg-mute", m ? "1" : "0"); if (this.out) this.out.gain.setTargetAtTime(this.level(), this.ctx.currentTime, 0.05); }
  // speed in m/s, top speed, throttle 0..1, skid 0..1, pitch: lower for big cars, higher for sports cars
  drive(speed, top, throttle, skid, pitch = 1) {
    if (!this.ctx) return; const t = this.ctx.currentTime, s = Math.abs(speed) / top;
    const gears = [0, 0.16, 0.32, 0.5, 0.7, 1.01], gi = Math.max(0, gears.findIndex((g) => s < g) - 1), rev = 0.25 + 0.75 * ((s - gears[gi]) / (gears[gi + 1] - gears[gi]));
    const f = (48 + rev * 105 + gi * 4) * pitch;
    for (const { o, mul } of this.osc) o.frequency.setTargetAtTime(f * mul, t, 0.04);
    this.eLp.frequency.setTargetAtTime(350 + rev * 900 + throttle * 1500, t, 0.06);
    this.eGain.gain.setTargetAtTime(0.1 + throttle * 0.13 + rev * 0.05, t, 0.08);
    this.wind.g.gain.setTargetAtTime(s * s * 0.22, t, 0.2); this.wind.bp.frequency.setTargetAtTime(300 + s * 900, t, 0.2);
    this.skidN.g.gain.setTargetAtTime(skid * 0.16, t, 0.05);
  }
  idle() { if (this.ctx) { this.eGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.3); this.wind.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.3); this.skidN.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1); } }
  crash(strength = 1) {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime, k = Math.min(1, strength);
    const s = c.createBufferSource(), lp = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; lp.type = "lowpass"; lp.frequency.setValueAtTime(5200, t); lp.frequency.exponentialRampToValueAtTime(300, t + 0.5);
    g.gain.setValueAtTime(0.9 * k, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3 + 0.5 * k); s.connect(lp).connect(g).connect(this.out); s.start(t, Math.random()); s.stop(t + 1);
    const o = c.createOscillator(), og = c.createGain(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(34, t + 0.25); og.gain.setValueAtTime(0.9 * k, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.35); o.connect(og).connect(this.out); o.start(t); o.stop(t + 0.4);
    for (const f of [523, 811, 1307, 2113]) { const m = c.createOscillator(), mg = c.createGain(); m.type = "square"; m.frequency.value = f * (0.9 + Math.random() * 0.2); mg.gain.setValueAtTime(0.07 * k, t + 0.01); mg.gain.exponentialRampToValueAtTime(0.0005, t + 0.12 + Math.random() * 0.25); m.connect(mg).connect(this.out); m.start(t); m.stop(t + 0.5); }
  }
  horn(vol = 0.2, low = false) {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime, g = c.createGain(), d = 0.18 + Math.random() * 0.4;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.02); g.gain.setValueAtTime(vol, t + d); g.gain.linearRampToValueAtTime(0, t + d + 0.05); g.connect(this.out);
    for (const f of low ? [310, 392] : [420, 525]) { const o = c.createOscillator(); o.type = "square"; o.frequency.value = f; const lp = c.createBiquadFilter(); lp.frequency.value = 1800; o.connect(lp).connect(g); o.start(t); o.stop(t + d + 0.1); }
  }
  beep(f = 660, d = 0.15) { if (!this.ctx) return; const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain(); o.frequency.value = f; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + d); o.connect(g).connect(this.out); o.start(t); o.stop(t + d + 0.05); }
}

// ── sparks and debris thrown by a crash ──
export function createSparks(scene, max = 160) {
  const pos = new Float32Array(max * 3), vel = new Float32Array(max * 3), life = new Float32Array(max);
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: "#ffd27a", size: 0.28, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  pts.frustumCulled = false; scene.add(pts); let next = 0;
  for (let i = 0; i < max; i++) pos[i * 3 + 1] = -99;
  return {
    burst(x, y, z, n = 30, power = 8) { for (let k = 0; k < n; k++) { const i = next = (next + 1) % max; pos.set([x, y, z], i * 3); vel.set([(Math.random() - 0.5) * power, Math.random() * power * 0.7, (Math.random() - 0.5) * power], i * 3); life[i] = 0.4 + Math.random() * 0.6; } },
    update(dt) { for (let i = 0; i < max; i++) { if (life[i] <= 0) continue; life[i] -= dt; vel[i * 3 + 1] -= 18 * dt; for (let a = 0; a < 3; a++) pos[i * 3 + a] += vel[i * 3 + a] * dt; if (life[i] <= 0 || pos[i * 3 + 1] < 0) { pos[i * 3 + 1] = -99; life[i] = 0; } } geo.attributes.position.needsUpdate = true; },
  };
}

// Lekki Run lo-fi: road model, car physics and autopilot. No three.js, so Node can run it (tests/lofi-time.mjs).
import { useRoad } from "./course.js";
export const STEP = 1 / 120; // fixed physics step
export const CAR = { accel: 24, max: 47, brake: 38, reverse: 8, drag: 0.12, steer: 2.3, steerFall: 28 };
export const NAMES = {
  ikeja: "Ikeja · Allen Avenue → Kudirat Abiola Way",
  express: "Lagos-Ibadan Expressway → Iyana-Oworo",
  bridge: "Third Mainland Bridge",
  island: "Lagos Island · Ring Road",
  vi: "Victoria Island · Ozumba Mbadiwe Avenue",
  toll: "Lekki toll gate · Lekki-Epe Expressway",
  admiralty: "Lekki Phase 1 · Admiralty Way",
  streets: "Fola Osibo Street → finish",
};
const HALF = { ikeja: 6.5, express: 9, bridge: 9, island: 7.5, vi: 8, toll: 9, admiralty: 6.5, streets: 5 };
export const BRIDGE_H = 7;
export const BOOTHS = [-9, -3, 3, 9]; // toll booth positions across the plaza (m from centre)
const ss = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export function createRoad(data) {
  const P = data.pts, N = P.length, sections = data.sections;
  const x = new Float32Array(N), z = new Float32Array(N), tx = new Float32Array(N), tz = new Float32Array(N);
  const y = new Float32Array(N), hw = new Float32Array(N), rad = new Float32Array(N), sec = new Uint8Array(N);
  for (let i = 0; i < N; i++) { x[i] = P[i][0]; z[i] = P[i][1]; }
  sections.forEach((s, k) => { for (let i = s.from; i <= s.to; i++) sec[i] = k; });
  for (let i = 0; i < N; i++) {
    const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1);
    const dx = x[b] - x[a], dz = z[b] - z[a], l = Math.hypot(dx, dz) || 1;
    tx[i] = dx / l; tz[i] = dz / l;
    // circumradius through i-4, i, i+4
    const p = Math.max(0, i - 4), q = Math.min(N - 1, i + 4);
    const ab = Math.hypot(x[i] - x[p], z[i] - z[p]), bc = Math.hypot(x[q] - x[i], z[q] - z[i]), ca = Math.hypot(x[q] - x[p], z[q] - z[p]);
    const cr = Math.abs((x[i] - x[p]) * (z[q] - z[p]) - (z[i] - z[p]) * (x[q] - x[p]));
    rad[i] = cr < 1e-6 ? 1e5 : (ab * bc * ca) / (2 * cr);
  }
  // half width: blend between sections over 30 samples; widen at the toll plaza
  const br = sections.find((s) => s.id === "bridge"), off = br.from; // the long route has a new stretch before the bridge
  const toll = sections.find((s) => s.id === "toll");
  const plaza = toll ? toll.from + 90 : -1;
  for (let i = 0; i < N; i++) {
    let w = HALF[sections[sec[i]].id];
    const s = sections[sec[i]];
    if (i - s.from < 30 && sec[i] > 0) { const prev = HALF[sections[sec[i] - 1].id]; w = prev + (w - prev) * ss((i - s.from) / 30); }
    if (plaza > 0) w = Math.max(w, 9 + 6 * ss(1 - Math.abs(i - plaza) / 45));
    hw[i] = w;
    y[i] = i >= off && i <= br.to ? BRIDGE_H * Math.min(ss((i - off) / 70), ss((br.to - i) / 70)) : 0;
  }
  useRoad(off, data.extra);
  return { N, x, z, tx, tz, y, hw, rad, sec, sections, plaza, finish: N - 20, off, long: off > 0 };
}

// Nearest centre-line sample, searching around the last known one.
export function nearest(road, px, pz, hint) {
  let best = hint, bd = Infinity;
  const a = Math.max(0, hint - 30), b = Math.min(road.N - 1, hint + 30);
  for (let i = a; i <= b; i++) { const d = (road.x[i] - px) ** 2 + (road.z[i] - pz) ** 2; if (d < bd) { bd = d; best = i; } }
  return best;
}
export const lateral = (road, i, px, pz) => (px - road.x[i]) * -road.tz[i] + (pz - road.z[i]) * road.tx[i]; // + = right of centre
export const roadHeading = (road, i) => Math.atan2(-road.tx[i], -road.tz[i]);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function newCar(road, lat = 0) {
  const i = 3, h = roadHeading(road, i);
  return { x: road.x[i] - road.tz[i] * lat, z: road.z[i] + road.tx[i] * lat, h, v: 0, i, lat, y: road.y[i], hit: 0 };
}

// One fixed step. input = { up, down, steer (-1 left .. 1 right) }
export function stepCar(c, input, road, dt = STEP) {
  const K = CAR;
  if (input.up) c.v += (c.v < 0 ? K.brake : K.accel * (1 - Math.max(0, c.v) / K.max)) * dt;
  else if (input.down) c.v -= (c.v > 0 ? K.brake : K.reverse) * dt;
  else c.v -= c.v * K.drag * dt + Math.sign(c.v) * 1.5 * dt;
  c.v = Math.max(-K.reverse, Math.min(K.max, c.v));
  if (!input.up && !input.down && Math.abs(c.v) < 0.3) c.v = 0;
  const rate = K.steer / (1 + Math.abs(c.v) / K.steerFall);
  c.h -= (input.steer || 0) * rate * dt * Math.max(-1, Math.min(1, c.v / 6));
  c.x += -Math.sin(c.h) * c.v * dt;
  c.z += -Math.cos(c.h) * c.v * dt;
  c.i = nearest(road, c.x, c.z, c.i);
  c.lat = lateral(road, c.i, c.x, c.z);
  const lim = road.hw[c.i] - 1.1;
  c.hit = Math.max(0, c.hit - dt);
  // where the car may be across the road: the main road, plus any side road open at this point (question splits)
  let want = Math.max(-lim, Math.min(lim, c.lat));
  if (road.branches) for (const b of road.branches) {
    if (c.i < b.from || c.i > b.to) continue;
    const o = b.off[c.i - b.from], lo = o - b.sw + 1.1, hi = o + b.sw - 1.1, w = Math.max(lo, Math.min(hi, c.lat));
    if (Math.abs(w - c.lat) < Math.abs(want - c.lat)) want = w;
  }
  if (want !== c.lat) {
    const over = c.lat - want;
    c.x -= -road.tz[c.i] * over; c.z -= road.tx[c.i] * over; c.lat -= over;
    const rh = roadHeading(road, c.i) + (c.v < 0 ? Math.PI : 0);
    const diff = wrap(rh - c.h);
    if (Math.abs(diff) > 0.35 && Math.abs(c.v) > 12 && c.hit === 0) { c.v *= 0.55; c.hit = 0.6; } // bang into the barrier
    c.h += diff * Math.min(1, 5 * dt);
    c.v -= c.v * 0.9 * dt; // scrape
  }
  // toll booths: solid blocks in the plaza
  if (road.plaza > 0 && Math.abs(c.i - road.plaza) <= 2) {
    for (const b of BOOTHS) {
      const d = c.lat - b;
      if (Math.abs(d) < 1.9) {
        const push = (d >= 0 ? 1.9 : -1.9) - d;
        c.x += -road.tz[c.i] * push; c.z += road.tx[c.i] * push; c.lat += push;
        if (c.hit === 0 && Math.abs(c.v) > 5) { c.v *= 0.3; c.hit = 0.8; }
      }
    }
  }
  if (c.i === 0) { // wall behind the start
    const along = (c.x - road.x[0]) * road.tx[0] + (c.z - road.z[0]) * road.tz[0];
    if (along < 0) { c.x -= road.tx[0] * along; c.z -= road.tz[0] * along; if (c.v < 0) c.v = 0; }
  }
  c.y = road.y[c.i];
  return c;
}

// Fastest safe speed at sample i, from how tight the car can turn at a given speed.
function cornerSpeed(r) {
  // turning radius at speed v is v*(1+v/f)/s; solve v*(1+v/f) = s*R*0.75
  const s = CAR.steer, f = CAR.steerFall, R = r * 0.75;
  return (-1 + Math.sqrt(1 + (4 * s * R) / f)) * f / 2;
}
// Simple driver: follows the centre line (or a lane, or a side road) and brakes in time for bends.
export const DRIVERS = { perfect: { corner: 1, brake: 0.8, top: 1 }, ordinary: { corner: 0.7, brake: 0.45, top: 0.9 } };
export function autopilot(c, road, lane = 0, d = DRIVERS.perfect) {
  const look = Math.min(road.N - 1, c.i + Math.round(6 + Math.abs(c.v) * 0.35)), off = typeof lane === "function" ? lane(look) : lane; // lane: metres from the centre, or a function of the sample (side roads)
  const tx = road.x[look] - road.tz[look] * off, tz = road.z[look] + road.tx[look] * off;
  const want = Math.atan2(-(tx - c.x), -(tz - c.z));
  const steer = Math.max(-1, Math.min(1, -wrap(want - c.h) * 3));
  let vmax = CAR.max * d.top;
  for (let j = c.i; j < Math.min(road.N, c.i + 220); j += 2) {
    const dist = (j - c.i) * 2;
    vmax = Math.min(vmax, Math.sqrt((cornerSpeed(road.rad[j]) * d.corner) ** 2 + 2 * CAR.brake * d.brake * dist));
  }
  return { up: c.v < vmax - 0.5, down: c.v > vmax + 1.5, steer };
}

// ── billboard spots (shared by the game and the admin site's spot map) ──
const SEC_NAME = { ikeja: "Ikeja", express: "Lagos-Ibadan Expressway", bridge: "Third Mainland Bridge", island: "Lagos Island", vi: "Victoria Island", toll: "Lekki toll gate", admiralty: "Admiralty Way", streets: "Last streets" };
// A test for "is this point clear of the road", using a grid of road samples (the bridge counts both carriageways).
export function roadClear(road) {
  const { N, x: RX, z: RZ, hw: HW, sections } = road, br = sections.find((s) => s.id === "bridge");
  const GRID = new Map(), CELL = 40, key = (a, b) => a * 100003 + b;
  for (let i = 0; i < N; i += 2) { const k = key(Math.floor(RX[i] / CELL), Math.floor(RZ[i] / CELL)); (GRID.get(k) || GRID.set(k, []).get(k)).push(i); }
  return function clear(px, pz, margin) {
    const cx = Math.floor(px / CELL), cz = Math.floor(pz / CELL);
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (const i of GRID.get(key(cx + a, cz + b)) || []) {
      const extra = i >= br.from && i <= br.to ? 3 * HW[i] + 3 : HW[i];
      if (Math.hypot(RX[i] - px, RZ[i] - pz) < margin + extra) return false;
    }
    return true;
  };
}
// Every billboard on the Lekki Run. The id is the road sample it stands at, so it stays put if other boards change.
// Samples count from the start of the bridge, so a board keeps its id (and its picture) on the long route too. The long
// route's new stretch has boards of its own ("p" ids, after the others so the built-in ads stay where they were).
export function lekkiSpots(road, clear = roadClear(road)) {
  const { x: RX, z: RZ, tx: TX, tz: TZ, hw: HW, sections, sec } = road;
  const B = sections.find((s) => s.id === "bridge"), o0 = B.from, end = sections.find((s) => s.id === "admiralty").to;
  const spots = [];
  let side = 1;
  const at = [];
  for (let i = o0 + 60; i < end; i += 105) at.push(i);
  for (let i = 60; i < o0 - 60; i += 105) at.push(i);
  for (const i of at) {
    const bridge = i >= o0 && i <= B.to;
    const off = side > 0 ? HW[i] + (bridge ? 9 : 8) : bridge ? -HW[i] - 2 - 2 * HW[i] - 9 : -HW[i] - 8;
    const x = RX[i] - TZ[i] * off, z = RZ[i] + TX[i] * off;
    if (!bridge && !clear(x, z, 7)) continue;
    const s = sections[sec[i]].id;
    spots.push({ id: i >= o0 ? "l" + (i - o0) : "p" + i, i, off, side, bridge, sec: s, x, z, ad: spots.length,
      name: `${SEC_NAME[s]} · ${(i * 2 / 1000).toFixed(1)} km · ${side > 0 ? "right" : "left"}${i < o0 ? " · Long races only" : ""}` }); // km from the start of this road
    side = -side;
  }
  return spots;
}

// Lagos traffic for the Lekki Run: danfos, taxis, cars, buses and trucks, with hold-ups ("go-slow").
// Every vehicle's place is worked out from the race clock alone, so every player sees exactly the same traffic.
// Plain logic with no drawing, so Node can run it (tests/lekki-traffic.mjs).
import { autopilot, CAR } from "../lofi/sim.js";
import { ALL_JAMS } from "../lofi/course.js";
export { ALL_JAMS }; // the hold-ups (course.js): they move with the route loaded
// what drives in Lagos traffic: [model, share, length, width, colours (for models that take a colour)]
export const KINDS = [
  ["danfo", 0.3, 4.7, 1.9, ["#f5b301"]],
  ["taxi", 0.08, 4.5, 1.8, ["#f5b301"]],
  ["car1", 0.16, 4.5, 1.8, ["#9aa0a6", "#e5e7eb", "#64748b", "#b91c1c", "#2f5bd3", "#d6d3d1"]],
  ["car2", 0.12, 4.2, 1.65, ["#cbd5e1", "#6b7280", "#1f9d55", "#f8fafc", "#c2671b"]],
  ["suv", 0.14, 4.7, 2.1, ["#3b5bab", "#f3f4f6", "#8b929c", "#9a8f84"]],
  ["pickup", 0.06, 5.2, 2.0, ["#ffffff"]],
  ["van", 0.05, 4.9, 2.0, ["#ffffff"]],
  ["bus", 0.04, 10.5, 2.6, ["#ffffff"]],
  ["truck", 0.05, 6.8, 2.4, ["#ffffff"]],
];
const FREE = 14, CRAWL = 4.5, LANES = 3, MIN_GAP = 11; // m/s; MIN_GAP: metres between rows in a hold-up (a bus is 10.5 m)
const ss = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

// cars: how many vehicles to have on the race's part of the road (from sample `from` to the end) at any moment;
// null = the usual amount. 0 = no traffic at all (only the racers).
export const TRAFFIC_LEVELS = { low: 0.35, normal: 1, high: 1.3 }; // high is about as full as the road gets without vehicles overlapping
export function createTraffic(road, { seed: seed0 = 11, jams = ALL_JAMS, rowGap = 12, fill = 0.85, cars = null, from = 8 } = {}) {
  if (cars === 0) jams = [];
  let seed = (Math.abs(seed0 | 0) % 2147483646) + 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const N = road.N, i0 = 8, i1 = N - 12, streets = road.sections.find((s) => s.id === "streets");
  const inJam = (i) => jams.some(([a, b]) => i >= a && i <= b);
  // speed along the road, then the time it takes traffic to reach each sample
  const sp = new Float32Array(N), tau = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) {
    let v = streets && i >= streets.from ? 11 : FREE;
    for (const [a, b] of jams) v = Math.min(v, CRAWL + (v - CRAWL) * (1 - Math.min(ss((i - a + 25) / 25), ss((b + 25 - i) / 25))));
    if (road.plaza > 0) v = Math.min(v, 6 + (v - 6) * (1 - ss(1 - Math.abs(i - road.plaza) / 30)));
    sp[i] = v; tau[i + 1] = tau[i] + 2 / v;
  }
  const T = tau[i1] - tau[i0], share = (tau[i1] - tau[Math.max(i0, Math.min(i1 - 1, from))]) / T; // the race's share of the loop
  let want = cars == null ? null : Math.round(cars / share); // vehicles on the whole loop
  if (want !== null) { const rows = Math.floor(T / (rowGap / CRAWL)), cap = rows * (LANES - 1); if (want > cap * 0.95) rowGap = Math.max(MIN_GAP, (rowGap * cap * 0.95) / want); fill = 1; } // never so close that vehicles overlap in a hold-up
  // Traffic comes in rows. Each row leaves one lane open, and the open lane drifts from row to row, so there is always a way to weave through.
  function latOf(l, i, jit) {
    const hw = road.hw[i]; let lat = -hw + ((l + 0.5) * 2 * hw) / LANES + jit;
    if (road.plaza > 0) lat += ((l - 1) * 6 - lat) * ss(1 - Math.abs(i - road.plaza) / 45);
    return lat;
  }
  const pick = () => { let r = rnd(), k = 0; while (k < KINDS.length - 1 && r > KINDS[k][1]) r -= KINDS[k++][1]; return k; };
  const list = [], H = rowGap / CRAWL; let open = Math.floor(rnd() * LANES);
  for (let r = 0; (r + 1) * H < T; r++) {
    if (rnd() < 0.3) open = Math.max(0, Math.min(LANES - 1, open + (rnd() < 0.5 ? -1 : 1)));
    for (let l = 0; l < LANES; l++) {
      if (l === open || rnd() > fill) continue;
      const kind = pick(), K = KINDS[kind];
      list.push({ q: l, t0: r * H + (K[2] > 6 ? 0 : (rnd() - 0.5) * 0.5), kind, len: K[2], wid: K[3], col: K[4][Math.floor(rnd() * K[4].length)], jit: (rnd() - 0.5) * 0.5 });
    }
  }
  if (want !== null) while (list.length > want) list.splice(Math.floor(rnd() * list.length), 1); // thin out at random to the exact number
  list.sort((x, y) => x.t0 - y.t0);
  const Q = [list];
  const count = list.length;
  const sampleAt = (u) => { let lo = i0, hi = i1; const target = tau[i0] + u; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (tau[m] <= target) lo = m; else hi = m; } return lo + (target - tau[lo]) / (tau[lo + 1] - tau[lo]); };
  // Vehicles between two samples at race time t. Fills `out` with { v, i, lat, sp } and returns how many.
  function around(t, lo, hi, out) {
    lo = Math.max(i0, Math.floor(lo)); hi = Math.min(i1 - 1, Math.floor(hi)); let n = 0; if (hi <= lo) return 0;
    const A = tau[lo] - tau[i0], span = tau[hi] - tau[lo];
    for (const list of Q) {
      const a = (((A - t) % T) + T) % T; let l = 0, h = list.length;
      while (l < h) { const m = (l + h) >> 1; if (list[m].t0 < a) l = m + 1; else h = m; }
      for (let k = 0; k < list.length; k++) {
        const v = list[(l + k) % list.length], d = (((v.t0 - a) % T) + T) % T; if (d > span) break;
        const i = sampleAt(A + d), ii = Math.min(N - 1, Math.round(i)), o = out[n] || (out[n] = {});
        o.v = v; o.i = i; o.lat = latOf(v.q, ii, v.jit); o.sp = sp[ii]; n++;
      }
    }
    return n;
  }
  // Racer against traffic near it. Returns the hit strength (0 = none). Slows the racer and nudges it clear.
  function collide(c, list, n) {
    let hit = 0;
    for (let k = 0; k < n; k++) {
      const o = list[k], v = o.v, d = (o.i - c.i) * 2; if (Math.abs(d) > v.len / 2 + 2.3) continue;
      const dl = c.lat - o.lat, reach = v.wid / 2 + 0.92; if (Math.abs(dl) >= reach) continue;
      const side = dl >= 0 ? 1 : -1, over = reach - Math.abs(dl), rel = c.v - o.sp;
      if (d > v.len / 2 - 0.4 && rel > 0) { if (rel > 5 && c.hit === 0) { hit = Math.max(hit, rel / 30); c.hit = 0.5; } c.v = Math.min(c.v, o.sp + 1); } // ran into the back of it
      else if (d < -v.len / 2 + 0.4) c.v = Math.max(c.v, o.sp + 0.5); // it caught us up: get shoved along
      else if (Math.abs(rel) > 8 && c.hit === 0) { hit = Math.max(hit, Math.abs(rel) / 60); c.hit = 0.4; c.v *= 0.9; }
      const push = side * Math.min(over, 0.4);
      c.x += -road.tz[c.i] * push; c.z += road.tx[c.i] * push; c.lat += push;
    }
    return hit;
  }
  // free distance ahead in a lane (metres) and the speed of what blocks it
  function ahead(i, lat, list, n, range = 90) {
    let best = range, s = 99;
    for (let k = 0; k < n; k++) { const o = list[k]; if (Math.abs(o.lat - lat) > 1.9) continue; const d = (o.i - i) * 2 - o.v.len / 2 - 2.4; if (d > -3 && d < best) { best = d; s = o.sp; } }
    return [best, s];
  }
  const laneCentres = (i) => { const hw = road.hw[i]; return [0, 1, 2].map((s) => -hw + ((s + 0.5) * 2 * hw) / LANES); };
  return { around, collide, ahead, inJam, jams, count, onRace: Math.round(count * share), laneCentres, period: T };
}

// A computer driver: follows a lane, changes lane to get past traffic, brakes when boxed in.
// drive(...) returns the input; drive.near / drive.n hold the traffic it looked at (use them for collide after the step).
export function createRival(skill = { corner: 0.8, brake: 0.6, top: 0.93 }) {
  let lane = 0, think = 0;
  const drive = (c, road, traffic, dt, t) => {
    const near = drive.near, n = (drive.n = traffic.around(t, c.i - 8, c.i + 70, near));
    think -= dt;
    if (think <= 0) {
      think = 0.35; let best = lane, score = -1e9;
      for (const l of traffic.laneCentres(c.i)) { const [d] = traffic.ahead(c.i, l, near, n, 130); const s = d - Math.abs(l - c.lat) * 4 + (Math.abs(l - lane) < 0.5 ? 6 : 0); if (s > score) { score = s; best = l; } }
      lane = best;
    }
    const lim = road.hw[c.i] - 1.6; lane = Math.max(-lim, Math.min(lim, lane));
    const route = drive.route, input = autopilot(c, road, route ? (i) => route(i) ?? lane : lane, skill), [gap, s] = traffic.ahead(c.i, c.lat, near, n, 80); // route: a side road to follow (question splits)
    const stop = (c.v * c.v - s * s) / (2 * CAR.brake * 0.7) + 5;
    if (gap < stop && c.v > s) { input.up = false; input.down = c.v > s + 2; }
    return input;
  };
  drive.near = []; drive.n = 0; drive.route = null;
  return drive;
}

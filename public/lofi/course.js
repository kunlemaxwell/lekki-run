// What is on the road in a Lekki Run race: slow-downs, boost pads, item boxes and colleagues to pick up.
// Worked out from the race seed and the race settings only, so every player gets the same course. No drawing here.
export const HAZARDS = {
  bug: { label: "Pothole", note: "Slowed while you get through · −20 points", icon: "🕳️", cap: 0.45, time: 2, pts: -20 },
  lazy: { label: "Broken-down car", note: "Half speed for 3 seconds · −20 points", icon: "🚗", cap: 0.5, time: 3, pts: -20 },
  negative: { label: "Flooded road", note: "Slowed · −40 points", icon: "🌊", cap: 0.6, time: 2.5, pts: -50 },
  roadworks: { label: "Roadworks", note: "Almost a full stop · −20 points", icon: "🚧", cap: 0.2, time: 1.2, pts: -20 },
};
export const ITEMS = {
  turbo: { name: "Turbo", icon: "🚀", note: "Speed boost for 4 seconds" },
  shield: { name: "Shield", icon: "🛡️", note: "Nothing slows you for 8 seconds" },
  coffee: { name: "Coffee", icon: "☕", note: "Clears a slow-down and gives a short boost" },
  siren: { name: "Siren", icon: "🚨", note: "Traffic cannot block you for 6 seconds" },
};
export const DEFAULT_SETTINGS = {
  pickups: true, colleagues: ["Ada", "Tunde", "Ngozi", "Emeka", "Bisi", "Chidi", "Funke", "Yemi"],
  blockers: { bug: { count: 8, every: "random" }, lazy: { count: 5, every: "random" }, negative: { count: 5, every: "random" }, roadworks: { count: 3, every: "random" }, traffic: { count: 7, every: "random" } },
};
export const PICK_LEN = 18; // samples of green lane before each colleague
// Questions: at a fixed set of places the road splits into separate roads, one per answer (left, straight on, right),
// which join the main road again about 300 m later. The roads for wrong answers wind, so they take longer.
// samples are 2 m. warn = how early the question shows; decide = where your road counts (mid-way along the split).
// warn = the question shows on screen from 250 m before the split; one banner hangs over the road at the split;
// decide = 60 m in, where the roads have parted, your road counts. gap = the least room between two questions,
// so the next question only shows once the last split has joined up again.
export const QUIZ = { warn: 125, right: 100, wrong: -30, slowCap: 0.55, slowT: 2.5, jamCap: 0.55, decide: 30, gap: 265 };
// Question categories (the admin site can rename them). Old questions with no category count as knowledge.
export const CATS = { know: "Knowledge", team: "Teamwork", values: "Values" };
export const catOf = (c) => (c in CATS ? c : "know");
export const QCOL = ["#2563eb", "#ea580c", "#7c3aed", "#0d9488"];
// One split: mouth = where the side roads start peeling off, rise/fall = how long they take to move out/back,
// gap = how far beyond the main road's edge the side road's centre runs, sw = half the side road's width,
// wig/waves = the bends on a wrong road.
export const SPLIT = { len: 140, mouth: 8, rise: 36, fall: 36, gap: 22, sw: 4.5, wig: 5, waves: 2, lens: { 1510: 110 } }; // lens: shorter where the real road kinks just after
// Where splits can be (start sample of each). Straight enough, clear of hold-ups, the toll plaza and the end of the
// bridge: worked out once from the route by tests/slots-scan.mjs. On the bridge only the right side is free.
// These numbers count from the start of the bridge (sample 0 of route.json). The long route (route-long.json) puts a new
// stretch before the bridge: useRoad() moves them along by its length and adds the new stretch's own (route.extra).
const BASE_SLOTS = [40, 210, 380, 675, 845, 1015, 1185, 1510, 1680, 1955, 2145, 2575, 3505];
const BRIDGE_TO = 1500;
// Hold-ups, as road sample ranges (2 m per sample), counted the same way. Traffic crawls here.
const BASE_JAMS = [[540, 660], [1340, 1450], [1840, 1940], [2440, 2560], [2915, 2985], [3400, 3490], [3850, 3920]];
let OFF = 0;
export let SLOTS = BASE_SLOTS, ALL_JAMS = BASE_JAMS;
// Called by createRoad (sim.js): the game loads one route per page.
export function useRoad(off = 0, extra = {}) {
  OFF = off;
  SLOTS = [...(extra.slots || []), ...BASE_SLOTS.map((a) => a + off)];
  ALL_JAMS = [...(extra.jams || []), ...BASE_JAMS.map(([a, b]) => [a + off, b + off])];
}
export const slotSides = (a) => (a >= OFF && a < OFF + BRIDGE_TO ? [1] : [-1, 1]);
const lenOf = (a) => SPLIT.lens[a - OFF] || SPLIT.len;
export const slotEnd = (a) => a + lenOf(a);
const ss = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
// How far out a side road is at its widest point at sample i of a split starting at a (0 = not yet out, 1 = fully out).
export function spread(a, i) { const t = i - a, S = SPLIT, end = lenOf(a) - S.mouth; if (t < S.mouth || t > end) return -1; return Math.min(ss((t - S.mouth) / S.rise), ss((end - t) / S.fall)); }
// Centre of a side road (metres from the main road's centre, + = right) at sample i, or null outside the split.
export function branchOff(road, a, side, wrong, i) {
  const k = spread(a, i); if (k < 0) return null;
  const S = SPLIT, hw = road.hw[i]; let o = hw - 2.6 + (S.gap + 2.6) * k;
  const f0 = a + S.mouth + S.rise, f1 = a + lenOf(a) - S.mouth - S.fall, waves = f1 - f0 >= 40 ? S.waves : 1;
  if (wrong && i > f0 && i < f1) { const u = (i - f0) / (f1 - f0); o += S.wig * Math.sin(2 * Math.PI * waves * u) * Math.sin(Math.PI * u); }
  return side * o;
}
// The roads open in a race: [{ from, to, side, off: Float32Array }] for stepCar (sim.js) and the drawing.
export function courseBranches(road, quiz) {
  const out = [];
  for (const x of quiz) for (const [r, side] of [["L", -1], ["R", 1]]) {
    const k = x.routes.indexOf(r); if (k < 0) continue;
    const from = x.i + SPLIT.mouth, to = slotEnd(x.i) - SPLIT.mouth, off = new Float32Array(to - from + 1);
    for (let i = from; i <= to; i++) off[i - from] = branchOff(road, x.i, side, k !== x.right, i);
    out.push({ from, to, side, off, sw: SPLIT.sw, a: x.i });
  }
  return out;
}
// Which road a car is on at sample i of question x: an index into x.routes (the nearest road if it is between two).
export function routeAt(road, x, i, lat) {
  let best = -1, bd = Infinity;
  for (let k = 0; k < x.routes.length; k++) {
    const r = x.routes[k];
    if (r === "S") { const d = Math.max(0, Math.abs(lat) - road.hw[i]); if (d <= 0.5) return k; if (d < bd) { bd = d; best = k; } continue; }
    const o = branchOff(road, x.i, r === "L" ? -1 : 1, k !== x.right, i); if (o === null) continue;
    const d = Math.max(0, Math.abs(lat - o) - SPLIT.sw); if (d <= 1) return k; if (d < bd) { bd = d; best = k; }
  }
  return best;
}
// The road you are plainly on once the roads have parted (-1 while still between them): the answer counts from here.
export function laneNow(road, x, i, lat) {
  if (spread(x.i, i) < 0.42) return -1; // by then there are 3 m or more between the roads
  for (let k = 0; k < x.routes.length; k++) {
    const r = x.routes[k];
    if (r === "S") { if (Math.abs(lat) <= road.hw[i]) return k; continue; }
    const o = branchOff(road, x.i, r === "L" ? -1 : 1, k !== x.right, i); if (o !== null && Math.abs(lat - o) <= SPLIT.sw) return k;
  }
  return -1;
}
export const ROUTE_WORD = { L: "keep left", S: "straight on", R: "keep right" }, ROUTE_ARROW = { L: "←", S: "↑", R: "→" };

// The split places a race uses: in order along the road, each far enough after the last that its question shows only
// once the last split has joined up again (QUIZ.gap). Short races fit 2, medium 4, the full route 8.
export function questionSlots(road, start) {
  const out = []; for (const a of SLOTS) if (a - QUIZ.warn >= start + 10 && slotEnd(a) < road.finish - 10 && (!out.length || a - out[out.length - 1] >= QUIZ.gap)) out.push(a);
  return out;
}
// Same order in every browser (Array.sort with a random compare is not).
export const shuffle = (a, r) => { for (let k = a.length - 1; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [a[k], a[j]] = [a[j], a[k]]; } return a; };
export const rng = (s0) => { let s = (Math.abs(s0 | 0) % 2147483646) + 1; return () => ((s = (s * 16807) % 2147483647) / 2147483647); };

// questions: [{ q, a, wrong: [...] }] in the order to ask them. Only as many as fit the route are used.
export function buildCourse(road, traffic, { seed: seed0 = 1, start = 3, settings = DEFAULT_SETTINGS, questions = [] } = {}) {
  const rnd = rng(seed0);
  const lo = start + 110, hi = road.finish - 60, taken = [], zones = []; // zones: stretches kept free for the road splits
  const inZone = (i, pad) => zones.some(([a, b]) => i >= a - pad && i <= b + pad);
  const clearOf = (i, gap, pad = 14) => i >= lo && i <= hi && !traffic.inJam(i - 12) && !traffic.inJam(i + 12) && Math.abs(i - road.plaza) > 60 && taken.every((j) => Math.abs(j - i) >= gap) && !inZone(i, pad);
  const place = (want, gap = 26, pad = 14) => { for (let k = 0; k < 60; k++) { const i = Math.round(want + k * 9); if (clearOf(i, gap, pad)) { taken.push(i); return i; } } return -1; };
  const lane = (i, l) => traffic.laneCentres(i)[l];
  // Questions first, at split places spread along the race; everything else keeps out of their way.
  // Their own random numbers, so the rest of the course doesn't move when the count changes.
  const quiz = [], qr = rng(seed0 * 7 + 3), usable = questionSlots(road, start);
  const qs = questions.slice(0, usable.length), pickSlots = qs.map((_, k) => usable[Math.floor(((k + 0.5) * usable.length) / qs.length)]);
  // Bridge places have only 2 roads: give them the 2-answer questions first, so 3-answer questions keep all their answers on land.
  const two = pickSlots.map((a) => slotSides(a).length === 1), order = [...qs.filter((q) => q.wrong.length < 2), ...qs.filter((q) => q.wrong.length >= 2)];
  const forSlot = []; for (let k = 0; k < qs.length; k++) if (two[k] && order.length && order[0].wrong.length < 2) forSlot[k] = order.shift();
  for (let k = 0; k < qs.length; k++) if (!forSlot[k]) { const j = order.findIndex((q) => q.wrong.length >= 2); forSlot[k] = order.splice(j >= 0 && !two[k] ? j : 0, 1)[0]; }
  forSlot.forEach((q, k) => {
    const a = pickSlots[k], all = slotSides(a).length === 2 ? ["L", "S", "R"] : ["S", "R"];
    const n = Math.min(1 + q.wrong.length, all.length), routes = n === all.length ? all : ["S", "R"];
    const wrong = shuffle([...q.wrong], qr).slice(0, n - 1), answers = shuffle([q.a, ...wrong], qr); // the right answer is never the one left out
    quiz.push({ i: a, q: q.q, cat: catOf(q.cat), routes, answers, right: answers.indexOf(q.a) }); zones.push([a - 170, slotEnd(a) + 10]); // from the banner's approach to the merge
  });
  const picks = [];
  if (settings.pickups !== false && hi > lo) {
    const names = (settings.colleagues || []).slice(0, 12), a = start + 190, b = road.finish - 130;
    names.forEach((name, k) => { const i = place(a + ((k + 0.5) * (b - a)) / names.length, 60, PICK_LEN + 16); if (i > 0) picks.push({ i, name }); });
  }
  const hazards = [];
  for (const type of Object.keys(HAZARDS)) {
    const b = settings.blockers?.[type] || { count: 0 }, every = parseFloat(b.every);
    for (let k = 0; k < b.count; k++) {
      const i = place(every > 0 ? lo + 40 + k * every * 500 + rnd() * 40 : lo + rnd() * (hi - lo));
      if (i > 0) { const l = Math.floor(rnd() * 3); hazards.push({ type, i, l, lat: lane(i, l) }); }
    }
  }
  const scatter = (count) => { const out = []; for (let k = 0; k < count; k++) { const i = place(lo + ((k + rnd()) * (hi - lo)) / count, 20); if (i > 0) { const l = Math.floor(rnd() * 3); out.push({ i, l, lat: lane(i, l) }); } } return out; };
  const span = (hi - lo) / 4000;
  const pads = scatter(Math.round(12 * span) + 2), boxes = scatter(Math.round(14 * span) + 2).map((b) => ({ ...b, item: Object.keys(ITEMS)[Math.floor(rnd() * 4)] }));
  return { picks, hazards, pads, boxes, quiz };
}

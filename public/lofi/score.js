// Lekki Run scoring, shared by the game (solo practice, live points) and the server (the real results).
// Four categories: speed (getting there, and being in front at each part of the route), teamwork (friends picked up,
// teamwork questions), values (values questions, and keeping clear of bugs, lazy and negative employees),
// knowledge (knowledge questions). Speed is worth the least on purpose: finishing first with nothing else
// loses to finishing third with the questions right and friends picked up.
export const SCORE = {
  place: [200, 150, 120, 100, 85, 70, 60], placeAfter: 50, // finishing 1st, 2nd, …; everyone else who finishes
  notDone: 40, // someone still driving when the race ends: up to this, by how far they got (always less than any finisher)
  cp: [20, 14, 10], cpAfter: 6, // reaching each new part of the route (bridge, island, VI, toll, Lekki, streets) 1st, 2nd, 3rd, later
  box: 10, boxMax: 5, // an item box with your hands full (speed)
  pick: 60, // each colleague picked up (teamwork)
  right: 100, wrong: -30, // each question, in its own category
  clean: 150, hit: { bug: 20, lazy: 20, roadworks: 20, negative: 40 }, // clean-driving bonus (values), less each slow-down you hit
};
export const CAT_KEYS = ["speed", "team", "values", "know"];
const QCATS = ["know", "team", "values"], HAZ = Object.keys(SCORE.hit);
const int = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));

// What a player did, as counters: { q: { know: [right, wrong], team: […], values: […] }, picks, haz: { bug, … }, boxes }
export function emptyEv() { return { q: { know: [0, 0], team: [0, 0], values: [0, 0] }, picks: 0, haz: { bug: 0, lazy: 0, negative: 0, roadworks: 0 }, boxes: 0 }; }
// Keep counters sane: whole numbers, never more than the race had (lim: { questions, picks, haz }).
export function cleanEv(ev, lim = {}) {
  const out = emptyEv(), qmax = lim.questions ?? 40;
  let left = qmax;
  for (const c of QCATS) { const r = int(ev?.q?.[c]?.[0], left); left -= r; const w = int(ev?.q?.[c]?.[1], left); left -= w; out.q[c] = [r, w]; }
  out.picks = int(ev?.picks, lim.picks ?? 12);
  for (const h of HAZ) out.haz[h] = int(ev?.haz?.[h], lim.haz ?? 60);
  out.boxes = int(ev?.boxes, 60);
  return out;
}
// One player's score. place = finishing order (1 = first; 0 = didn't finish), progress 0..1, cps = their arrival rank (1 = first) at each new part of the route.
export function scorePlayer({ place = 0, progress = 0, cps = [], ev }) {
  const S = SCORE, e = cleanEv(ev, { questions: 99 });
  const finish = place > 0 ? S.place[place - 1] ?? S.placeAfter : Math.round(S.notDone * Math.max(0, Math.min(1, progress)));
  const cpPts = cps.reduce((a, r) => a + (r > 0 ? S.cp[r - 1] ?? S.cpAfter : 0), 0);
  const speed = finish + cpPts + S.box * Math.min(e.boxes, S.boxMax);
  const q = (c) => e.q[c][0] * S.right + e.q[c][1] * S.wrong;
  const hits = HAZ.reduce((a, h) => a + e.haz[h] * S.hit[h], 0);
  const team = e.picks * S.pick + q("team"), values = Math.max(0, S.clean - hits) + q("values"), know = q("know");
  return { speed, team, values, know, total: speed + team + values + know, finishPts: finish, cpPts, clean: Math.max(0, S.clean - hits), ev: e };
}
// Order a list of { …, s: scorePlayer(…), time (ms or null), progress } best first: points, then time, then how far they got.
export function rank(list) {
  return [...list].sort((a, b) => b.s.total - a.s.total || (a.time ?? Infinity) - (b.time ?? Infinity) || (b.progress || 0) - (a.progress || 0));
}
// A short line for the winner's card, e.g. "3rd to the finish · 7 of 7 questions right · 8 friends picked up · no slow-downs hit".
export function story(p) {
  const e = p.s.ev, right = QCATS.reduce((a, c) => a + e.q[c][0], 0), asked = QCATS.reduce((a, c) => a + e.q[c][0] + e.q[c][1], 0), hits = HAZ.reduce((a, h) => a + e.haz[h], 0);
  const ord = (n) => n + (["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || "th");
  const bits = [p.place ? `${ord(p.place)} to the finish` : "still on the road at the end"];
  if (asked) bits.push(`${right} of ${asked} question${asked === 1 ? "" : "s"} right`);
  bits.push(e.picks ? `${e.picks} friend${e.picks === 1 ? "" : "s"} picked up` : "no friends picked up");
  bits.push(hits ? `${hits} slow-down${hits === 1 ? "" : "s"} hit` : "no slow-downs hit");
  return bits.join(" · ");
}

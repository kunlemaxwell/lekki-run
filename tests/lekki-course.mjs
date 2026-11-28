// Question splits on the Lekki Run: same seed = same course, nothing overlaps, all three lengths.
// usage: node tests/lekki-course.mjs
import { readFileSync } from "node:fs";
import { createRoad } from "../public/lofi/sim.js";
import { createTraffic, ALL_JAMS } from "../public/hifi/traffic.js";
import { buildCourse, PICK_LEN, DEFAULT_SETTINGS, SLOTS, QUIZ, slotEnd, slotSides } from "../public/lofi/course.js";
import { DEFAULT_QUESTIONS } from "../public/lofi/questions.js";
const road = createRoad(JSON.parse(readFileSync(new URL("../public/lofi/" + (process.env.ROUTE || "route.json"), import.meta.url)))); // ROUTE=route-long.json for the long route
const vi = road.sections.find((s) => s.id === "vi");
const STARTS = road.long ? { long: 10 } : { short: vi.from + 20, medium: 1100, full: 10 };
let pass = 0, fail = 0; const check = (n, ok, x = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`); ok ? pass++ : fail++; };
const qs = [...DEFAULT_QUESTIONS, ...DEFAULT_QUESTIONS.map((q) => ({ ...q, q: q.q + " (again)" }))]; // 28, more than fit
for (const [len, start] of Object.entries(STARTS)) {
  const t = createTraffic(road, { seed: 4242, jams: ALL_JAMS });
  const a = buildCourse(road, t, { seed: 4242, start, settings: DEFAULT_SETTINGS, questions: qs });
  const b = buildCourse(road, t, { seed: 4242, start, settings: DEFAULT_SETTINGS, questions: qs });
  const Q = a.quiz;
  check(`${len}: same seed gives the same questions and roads`, JSON.stringify(Q) === JSON.stringify(b.quiz) && JSON.stringify(a.hazards) === JSON.stringify(b.hazards));
  check(`${len}: the questions that fit (${Q.length})`, Q.length >= ({ short: 2, medium: 4, full: 7, long: 12 })[len], Q.map((x) => `${x.i}:${x.routes.join("")}`).join(" "));
  check(`${len}: each question shows only after the one before has joined up again`, Q.every((x, k) => !k || x.i - QUIZ.warn >= slotEnd(Q[k - 1].i)), Q.map((x) => x.i).join(" "));
  check(`${len}: questions carry their category`, Q.every((x) => ["know", "team", "values"].includes(x.cat)));
  check(`${len}: every question is at a split place, in order, none twice`, Q.every((x, k) => SLOTS.includes(x.i) && (!k || x.i > Q[k - 1].i)));
  check(`${len}: the signs (300 m before) come after the start, the split ends before the finish`, Q.every((x) => x.i - 150 > start && slotEnd(x.i) < road.finish));
  check(`${len}: one answer per road, the right one among them`, Q.every((x) => x.answers.length === x.routes.length && x.answers[x.right] && x.routes.length >= 2 && x.routes.length <= 3));
  check(`${len}: left roads only where there is room (not on the bridge)`, Q.every((x) => !x.routes.includes("L") || slotSides(x.i).includes(-1)));
  const inSplit = (i, pad = 0) => Q.some((x) => i >= x.i - 170 - pad && i <= slotEnd(x.i) + 10 + pad);
  check(`${len}: no slow-downs, pads or boxes from the first sign to the merge`, ![...a.hazards, ...a.pads, ...a.boxes].some((h) => inSplit(h.i)));
  check(`${len}: no colleague pick-up there either`, !a.picks.some((p) => inSplit(p.i + 2) || inSplit(p.i - PICK_LEN)));
  check(`${len}: not in the toll plaza or a hold-up`, Q.every((x) => Math.abs(x.i - road.plaza) > 110 && !t.inJam(x.i) && !t.inJam(slotEnd(x.i))));
}
{ // fewer questions than places: spread out, not bunched at the start
  const t = createTraffic(road, { seed: 7, jams: ALL_JAMS }), c = buildCourse(road, t, { seed: 7, start: 10, settings: DEFAULT_SETTINGS, questions: DEFAULT_QUESTIONS.slice(0, 4) });
  check("4 questions on the full route are spread out", c.quiz.length === 4 && c.quiz[3].i - c.quiz[0].i > 1500, c.quiz.map((x) => x.i).join(" "));
}
console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);

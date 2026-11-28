// Scoring: speed counts, but questions, colleagues and clean driving count for more.
// usage: node tests/score-test.mjs
import { scorePlayer, rank, cleanEv, emptyEv, story } from "../public/lofi/score.js";
let pass = 0, fail = 0; const check = (n, ok, x = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`); ok ? pass++ : fail++; };
const ev = (o) => Object.assign(emptyEv(), o);
// 1st home: 2 of 7 right, no pick-ups, 6 slow-downs; 3rd home: 7 of 7 right, 8 pick-ups, 1 slow-down
const fast = scorePlayer({ place: 1, cps: [1, 1, 1, 1, 1], ev: ev({ q: { know: [1, 3], team: [1, 1], values: [0, 1] }, haz: { bug: 3, lazy: 2, negative: 0, roadworks: 1 } }) });
const good = scorePlayer({ place: 3, cps: [3, 3, 3, 3, 3], ev: ev({ q: { know: [3, 0], team: [2, 0], values: [2, 0] }, picks: 8, haz: { bug: 1, lazy: 0, negative: 0, roadworks: 0 } }) });
check("First home with little else", fast.total === 380 && fast.speed === 300, JSON.stringify(fast));
check("Third home with everything right beats the first home", good.total === 1480 && good.total > fast.total, `${good.total} vs ${fast.total}`);
check("Categories add up", good.speed + good.team + good.values + good.know === good.total && good.team === 8 * 60 + 200 && good.know === 300 && good.values === 130 + 200);
const dnf = scorePlayer({ place: 0, progress: 0.99, ev: emptyEv() }), last = scorePlayer({ place: 12, ev: emptyEv() });
check("Still driving at the end scores less speed than any finisher", dnf.speed < last.speed && dnf.speed === 40, `${dnf.speed} < ${last.speed}`);
check("Clean-driving bonus never goes below 0", scorePlayer({ ev: ev({ haz: { bug: 50, lazy: 0, negative: 9, roadworks: 0 } }) }).values === 0);
const c = cleanEv({ q: { know: [50, 2], team: [-3, 1], values: ["x", 0] }, picks: 99, haz: { bug: 2.7 }, boxes: -1 }, { questions: 7, picks: 8 });
check("Counters are cleaned: no more questions than the race had, whole numbers, no negatives", c.q.know[0] === 7 && c.q.know[1] === 0 && c.q.team[0] === 0 && c.picks === 8 && c.haz.bug === 2 && c.boxes === 0, JSON.stringify(c));
const order = rank([{ id: "a", s: fast, time: 200000 }, { id: "b", s: good, time: 230000 }, { id: "c", s: { total: 380 }, time: 190000 }]);
check("Ranking: points first, then time", order.map((x) => x.id).join("") === "bca");
check("Winner's line", story({ place: 3, s: good }) === "3rd to the finish · 7 of 7 questions right · 8 friends picked up · 1 slow-down hit", story({ place: 3, s: good }));
console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);

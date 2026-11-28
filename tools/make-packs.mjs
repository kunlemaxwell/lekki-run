// Draws the topic packs' billboards (our own artwork: shapes and text, no photos) and writes src/packs.js.
// node tools/make-packs.mjs   → public/packs/<topic>/<n>.webp + src/packs.js
import sharp from "sharp";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { PACK_CONTENT } from "./packs-content.mjs";
import { fileURLToPath } from "node:url";

const W = 1024, H = 380, FONT = "Helvetica, Arial, sans-serif";
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function wrap(text, max) {
  const out = []; let line = "";
  for (const w of text.split(" ")) { if ((line + " " + w).trim().length > max) { out.push(line.trim()); line = w; } else line += " " + w; }
  if (line.trim()) out.push(line.trim());
  return out;
}
// Graphics, drawn in a 300 × 300 box (placed on the left of the board).
const G = {
  flagNG: () => `<rect x="10" y="60" width="280" height="180" rx="10" fill="#fff"/><rect x="20" y="70" width="260" height="160" rx="6" fill="#fff"/><rect x="20" y="70" width="87" height="160" fill="#008751"/><rect x="193" y="70" width="87" height="160" fill="#008751"/><rect x="20" y="70" width="260" height="160" rx="6" fill="none" stroke="#0b3" stroke-opacity=".25"/>`,
  flagGH: () => `<rect x="20" y="70" width="260" height="54" fill="#ce1126"/><rect x="20" y="124" width="260" height="54" fill="#fcd116"/><rect x="20" y="178" width="260" height="54" fill="#006b3f"/><polygon points="150,128 158,150 181,150 162,163 169,185 150,172 131,185 138,163 119,150 142,150" fill="#000"/>`,
  flagJP: () => `<rect x="20" y="70" width="260" height="170" rx="6" fill="#fff" stroke="#cbd5e1"/><circle cx="150" cy="155" r="52" fill="#bc002d"/>`,
  flagDE: () => `<rect x="20" y="70" width="260" height="56" fill="#000"/><rect x="20" y="126" width="260" height="56" fill="#dd0000"/><rect x="20" y="182" width="260" height="56" fill="#ffce00"/>`,
  naira: (c) => `<circle cx="150" cy="150" r="115" fill="#fff"/><text x="150" y="150" dy=".35em" font-size="150" font-weight="700" text-anchor="middle" fill="${c}" font-family="${FONT}">₦</text>`,
  bridge: () => `<rect x="10" y="210" width="280" height="40" fill="#38bdf8" opacity=".7"/><path d="M10 170 Q150 110 290 170" stroke="#fff" stroke-width="10" fill="none"/>${[40, 95, 150, 205, 260].map((x) => `<rect x="${x - 6}" y="${150 + Math.abs(x - 150) / 4}" width="12" height="${70 - Math.abs(x - 150) / 4}" fill="#fff"/>`).join("")}<rect x="10" y="165" width="280" height="10" fill="#fff"/>`,
  rivers: () => `<path d="M20 70 C90 120 110 150 150 170 C200 190 230 230 290 250" stroke="#38bdf8" stroke-width="22" fill="none" stroke-linecap="round"/><path d="M270 60 C220 110 190 140 150 170" stroke="#7dd3fc" stroke-width="16" fill="none" stroke-linecap="round"/><circle cx="150" cy="170" r="12" fill="#fff"/>`,
  pin: (c) => `<path d="M150 40 C95 40 60 80 60 130 C60 190 150 260 150 260 C150 260 240 190 240 130 C240 80 205 40 150 40 Z" fill="#fff"/><circle cx="150" cy="128" r="36" fill="${c}"/>`,
  star: () => `<polygon points="150,40 178,118 260,118 194,166 218,246 150,198 82,246 106,166 40,118 122,118" fill="#fff"/>`,
  mountain: () => `<polygon points="20,250 150,60 280,250" fill="#78350f"/><polygon points="150,60 115,112 132,104 150,122 168,104 185,112" fill="#fff"/><circle cx="245" cy="80" r="26" fill="#fde047"/>`,
  dunes: () => `<circle cx="225" cy="85" r="34" fill="#fde047"/><path d="M0 220 Q80 150 160 210 Q220 170 300 200 L300 300 L0 300 Z" fill="#f59e0b"/><path d="M0 260 Q100 210 190 255 Q250 230 300 250 L300 300 L0 300 Z" fill="#d97706"/>`,
  falls: () => `<rect x="20" y="70" width="260" height="40" fill="#166534"/>${[50, 85, 120, 155, 190, 225, 255].map((x) => `<rect x="${x}" y="110" width="22" height="130" fill="#e0f2fe" opacity=".9"/>`).join("")}<ellipse cx="150" cy="248" rx="140" ry="24" fill="#bae6fd"/>`,
  globe: () => `<circle cx="150" cy="150" r="115" fill="#3b82f6" stroke="#fff" stroke-width="6"/><ellipse cx="150" cy="150" rx="55" ry="115" fill="none" stroke="#fff" stroke-width="4"/><line x1="35" y1="150" x2="265" y2="150" stroke="#fff" stroke-width="4"/><path d="M55 95 H245 M55 205 H245" stroke="#fff" stroke-width="3"/>`,
  tower: () => `<path d="M150 30 L175 270 H205 L160 30 Z M150 30 L125 270 H95 L140 30 Z" fill="#fff"/><rect x="115" y="160" width="70" height="10" fill="#fff"/><rect x="105" y="215" width="90" height="10" fill="#fff"/>`,
  waves: () => [0, 1, 2, 3].map((k) => `<path d="M10 ${110 + k * 40} q35 -24 70 0 t70 0 t70 0 t70 0" stroke="#fff" stroke-width="${10 - k * 1.5}" fill="none" opacity="${1 - k * 0.18}"/>`).join(""),
  tileAu: () => tile("Au", "79", "Gold", "#ca8a04"),
  tileFe: () => tile("Fe", "26", "Iron", "#64748b"),
  water: () => `<line x1="150" y1="150" x2="78" y2="215" stroke="#fff" stroke-width="12"/><line x1="150" y1="150" x2="222" y2="215" stroke="#fff" stroke-width="12"/><circle cx="150" cy="140" r="62" fill="#ef4444"/><text x="150" y="140" dy=".35em" font-size="54" font-weight="700" text-anchor="middle" fill="#fff" font-family="${FONT}">O</text><circle cx="72" cy="222" r="38" fill="#fff"/><circle cx="228" cy="222" r="38" fill="#fff"/><text x="72" y="222" dy=".35em" font-size="36" font-weight="700" text-anchor="middle" fill="#334155" font-family="${FONT}">H</text><text x="228" y="222" dy=".35em" font-size="36" font-weight="700" text-anchor="middle" fill="#334155" font-family="${FONT}">H</text>`,
  air: () => `<circle cx="150" cy="150" r="110" fill="#fff"/><path d="M150 150 L150 40 A110 110 0 1 1 63 217 Z" fill="#60a5fa"/><text x="185" y="175" font-size="40" font-weight="700" fill="#fff" font-family="${FONT}">78%</text>`,
  ph: () => [...Array(15)].map((_, k) => `<rect x="${12 + k * 18.5}" y="110" width="17" height="80" fill="hsl(${k * 19}, 80%, 52%)"/>`).join("") + `<text x="150" y="235" font-size="34" font-weight="700" text-anchor="middle" fill="#fff" font-family="${FONT}">0 · 7 · 14</text>`,
  flask: () => `<path d="M120 40 H180 V120 L250 250 Q255 262 240 262 H60 Q45 262 50 250 L120 120 Z" fill="#fff"/><path d="M95 175 H205 L245 255 H55 Z" fill="#a78bfa"/><circle cx="130" cy="215" r="10" fill="#fff"/><circle cx="170" cy="200" r="7" fill="#fff"/>`,
  sun: () => `<circle cx="150" cy="150" r="70" fill="#fbbf24"/>` + [...Array(12)].map((_, k) => { const a = (k * Math.PI) / 6; return `<line x1="${150 + Math.cos(a) * 90}" y1="${150 + Math.sin(a) * 90}" x2="${150 + Math.cos(a) * 125}" y2="${150 + Math.sin(a) * 125}" stroke="#fbbf24" stroke-width="10" stroke-linecap="round"/>`; }).join(""),
  saturn: () => `<ellipse cx="150" cy="150" rx="135" ry="34" fill="none" stroke="#fde68a" stroke-width="14" transform="rotate(-18 150 150)"/><circle cx="150" cy="150" r="70" fill="#f59e0b"/><path d="M84 160 A70 70 0 0 0 216 140" fill="none" stroke="#fde68a" stroke-width="14" transform="rotate(-18 150 150)"/>`,
  jupiter: () => `<circle cx="150" cy="150" r="115" fill="#d6a46c"/>${[95, 125, 165, 200].map((y, k) => `<rect x="35" y="${y}" width="230" height="${12 + k * 3}" fill="#a16207" opacity=".55"/>`).join("")}<ellipse cx="195" cy="185" rx="26" ry="14" fill="#b91c1c"/><circle cx="150" cy="150" r="115" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="4"/>`,
  moon: () => `<circle cx="150" cy="150" r="110" fill="#e2e8f0"/><circle cx="110" cy="115" r="20" fill="#cbd5e1"/><circle cx="185" cy="185" r="28" fill="#cbd5e1"/><circle cx="175" cy="100" r="12" fill="#cbd5e1"/>`,
  rocket: () => `<path d="M150 30 C195 70 200 150 185 220 H115 C100 150 105 70 150 30 Z" fill="#fff"/><circle cx="150" cy="115" r="22" fill="#38bdf8"/><path d="M115 180 L75 240 L118 225 Z M185 180 L225 240 L182 225 Z" fill="#ef4444"/><path d="M125 222 Q150 290 175 222 Z" fill="#f59e0b"/>`,
  mars: () => `<circle cx="150" cy="150" r="115" fill="#c2410c"/><circle cx="110" cy="120" r="22" fill="#9a3412"/><circle cx="190" cy="180" r="30" fill="#9a3412"/><circle cx="175" cy="95" r="14" fill="#9a3412"/>`,
  heart: () => `<path d="M150 255 C60 190 30 140 55 95 C80 50 135 55 150 100 C165 55 220 50 245 95 C270 140 240 190 150 255 Z" fill="#fff"/><path d="M60 165 H115 L130 130 L150 195 L168 150 H240" fill="none" stroke="#e11d48" stroke-width="9" stroke-linejoin="round"/>`,
  bone: () => `<g transform="rotate(-30 150 150)"><rect x="70" y="132" width="160" height="36" fill="#fff"/><circle cx="70" cy="128" r="28" fill="#fff"/><circle cx="70" cy="172" r="28" fill="#fff"/><circle cx="230" cy="128" r="28" fill="#fff"/><circle cx="230" cy="172" r="28" fill="#fff"/></g><text x="150" y="275" font-size="40" font-weight="700" text-anchor="middle" fill="#fff" font-family="${FONT}">206</text>`,
  ear: () => `<path d="M175 50 C110 50 80 100 85 150 C90 190 120 190 125 225 C130 260 165 265 180 240 C195 215 215 200 220 150 C225 95 210 50 175 50 Z" fill="#fff"/><path d="M175 95 C140 95 125 125 135 150 C145 170 165 160 165 145" fill="none" stroke="#be123c" stroke-width="8" stroke-linecap="round"/>`,
  lungs: () => `<rect x="142" y="50" width="16" height="70" fill="#fff"/><path d="M142 110 C90 100 55 160 60 220 C62 250 95 255 125 240 C140 232 142 200 142 170 Z" fill="#fff"/><path d="M158 110 C210 100 245 160 240 220 C238 250 205 255 175 240 C160 232 158 200 158 170 Z" fill="#fff"/>`,
  skin: () => [...Array(5)].map((_, k) => `<rect x="30" y="${60 + k * 40}" width="240" height="40" fill="${["#fde7d9", "#f2c7a5", "#d79b6f", "#a86b42", "#6b4226"][k]}"/>`).join("") + `<rect x="30" y="60" width="240" height="200" rx="8" fill="none" stroke="#fff" stroke-width="5"/>`,
  brain: () => `<path d="M150 70 C120 40 70 55 65 95 C35 110 40 160 65 170 C60 210 100 235 135 220 C145 235 160 235 165 220 C200 235 240 210 235 170 C260 160 265 110 235 95 C230 55 180 40 150 70 Z" fill="#fda4af"/><path d="M150 72 V220 M95 110 C115 120 120 140 110 160 M205 110 C185 120 180 140 190 160" stroke="#be123c" stroke-width="6" fill="none" stroke-linecap="round"/>`,
  pi: (c) => big("π", c),
  triangle: () => `<polygon points="45,245 255,245 150,60" fill="none" stroke="#fff" stroke-width="12" stroke-linejoin="round"/><text x="150" y="205" font-size="40" font-weight="700" text-anchor="middle" fill="#fff" font-family="${FONT}">180°</text>`,
  pyth: () => `<polygon points="60,240 240,240 60,80" fill="none" stroke="#fff" stroke-width="10" stroke-linejoin="round"/><rect x="60" y="215" width="25" height="25" fill="none" stroke="#fff" stroke-width="5"/><text x="150" y="275" font-size="32" font-weight="700" text-anchor="middle" fill="#fff" font-family="${FONT}">a² + b² = c²</text>`,
  zero: (c) => big("0", c),
  two: (c) => big("2", c),
  fib: () => `<path d="M150 150 a10 10 0 0 1 10 10 a20 20 0 0 1 -20 20 a30 30 0 0 1 -30 -30 a50 50 0 0 1 50 -50 a80 80 0 0 1 80 80 a130 130 0 0 1 -130 130" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" transform="translate(10 -30)"/>`,
  code: (c) => big("</>", c, 110),
  binary: () => ["01000001", "01001001", "01010010"].map((t, k) => `<text x="150" y="${110 + k * 60}" font-size="38" font-weight="700" text-anchor="middle" fill="#fff" font-family="Menlo, Courier New, monospace">${t}</text>`).join(""),
  lock: () => `<path d="M100 140 V105 A50 50 0 0 1 200 105 V140" fill="none" stroke="#fff" stroke-width="18"/><rect x="75" y="135" width="150" height="125" rx="14" fill="#fff"/><circle cx="150" cy="190" r="16" fill="#334155"/><rect x="144" y="195" width="12" height="35" fill="#334155"/>`,
  shield: () => `<path d="M150 35 L255 75 V145 C255 210 210 250 150 270 C90 250 45 210 45 145 V75 Z" fill="#fff"/><path d="M100 150 L138 188 L205 115" fill="none" stroke="#16a34a" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>`,
  quill: () => `<path d="M235 45 C150 70 95 140 75 245 L90 250 C115 160 160 110 235 45 Z" fill="#fff"/><path d="M235 45 C200 120 150 175 95 215" fill="none" stroke="#a5f3fc" stroke-width="5"/>`,
  byte: () => [...Array(8)].map((_, k) => `<rect x="${22 + k * 33}" y="115" width="27" height="70" rx="5" fill="${k % 3 ? "#fff" : "#a5f3fc"}"/><text x="${35.5 + k * 33}" y="150" dy=".35em" font-size="24" font-weight="700" text-anchor="middle" fill="#334155" font-family="${FONT}">${"01000010"[k]}</text>`).join("") + `<text x="150" y="235" font-size="32" font-weight="700" text-anchor="middle" fill="#fff" font-family="${FONT}">1 byte = 8 bits</text>`,
};
function tile(sym, num, name, col) {
  return `<rect x="45" y="45" width="210" height="210" rx="14" fill="#fff"/><rect x="45" y="45" width="210" height="210" rx="14" fill="none" stroke="${col}" stroke-width="10"/><text x="70" y="88" font-size="30" font-weight="700" fill="${col}" font-family="${FONT}">${num}</text><text x="150" y="160" dy=".35em" font-size="100" font-weight="700" text-anchor="middle" fill="#111827" font-family="${FONT}">${sym}</text><text x="150" y="232" font-size="28" text-anchor="middle" fill="#374151" font-family="${FONT}">${name}</text>`;
}
function big(t, c, size = 190) { return `<circle cx="150" cy="150" r="120" fill="#fff"/><text x="150" y="150" dy=".35em" font-size="${size}" font-weight="700" text-anchor="middle" fill="${c}" font-family="${FONT}">${esc(t)}</text>`; }

function factBoard(p, [g, kicker, fact]) {
  const lines = wrap(fact, 27);
  const size = lines.length > 3 ? 36 : 42;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="${p.color}"/>
  <rect x="0" y="${H - 54}" width="${W}" height="54" fill="#000" opacity=".22"/>
  <g transform="translate(25 22) scale(0.95)">${G[g](p.color)}</g>
  <text x="345" y="78" font-size="30" font-weight="700" fill="${p.accent}" font-family="${FONT}" letter-spacing="1">${esc(kicker.toUpperCase())}</text>
  ${lines.map((l, k) => `<text x="345" y="${135 + k * (size + 12)}" font-size="${size}" font-weight="700" fill="#fff" font-family="${FONT}">${esc(l)}</text>`).join("")}
  <text x="345" y="${H - 18}" font-size="24" fill="#fff" opacity=".9" font-family="${FONT}">${esc(p.name)} · Lekki Run trivia</text>
</svg>`;
}
function titleBoard(p) {
  const lines = wrap(p.name.toUpperCase(), 26);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="${p.color}"/>
  <rect x="24" y="24" width="${W - 48}" height="${H - 48}" rx="18" fill="none" stroke="${p.accent}" stroke-width="6"/>
  <text x="${W / 2}" y="96" font-size="30" font-weight="700" text-anchor="middle" fill="${p.accent}" font-family="${FONT}" letter-spacing="2">LEKKI RUN TRIVIA</text>
  ${lines.map((l, k) => `<text x="${W / 2}" y="${175 + k * 66}" font-size="58" font-weight="700" text-anchor="middle" fill="#fff" font-family="${FONT}">${esc(l)}</text>`).join("")}
  <text x="${W / 2}" y="${H - 52}" font-size="28" text-anchor="middle" fill="#fff" opacity=".92" font-family="${FONT}">Take the road with the right answer</text>
</svg>`;
}

// Board spots on the usual route (the same ids the admin site uses), and the finish banner.
const { createRoad, lekkiSpots } = await import(new URL("../public/lofi/sim.js", import.meta.url));
const R = createRoad(JSON.parse(readFileSync(new URL("../public/lofi/route.json", import.meta.url), "utf8")));
const spots = lekkiSpots(R).sort((a, b) => a.i - b.i).map((s) => s.id);

const packs = [];
for (const p of PACK_CONTENT) {
  const dir = new URL(`../public/packs/${p.id}/`, import.meta.url); mkdirSync(dir, { recursive: true });
  const files = [];
  const save = async (name, svg) => { await sharp(Buffer.from(svg)).webp({ quality: 82 }).toFile(fileURLToPath(new URL(name, dir))); files.push(`/packs/${p.id}/${name}`); };
  await save("0.webp", titleBoard(p));
  for (const [k, b] of p.boards.entries()) await save(`${k + 1}.webp`, factBoard(p, b));
  // the title board every fourth board, the facts in between; the title on the finish banner too
  const lekki = { lfinish: files[0] };
  spots.forEach((id, k) => { lekki[id] = k % 4 === 0 ? files[0] : files[1 + ((k - Math.floor(k / 4) - 1 + p.boards.length) % p.boards.length)]; });
  packs.push({ id: p.id, name: p.name, questions: p.questions, boards: { lekki } });
  console.log(p.id, files.length, "boards,", p.questions.length, "questions");
}
writeFileSync(new URL("../src/packs.js", import.meta.url), "// Topic packs (made by tools/make-packs.mjs from tools/packs-content.mjs). Loaded into the admin store by copies\n// of the game that ship with topics (src/edition.js: topics: true); an admin can change or delete them there.\nexport const PACKS = " + JSON.stringify(packs) + ";\n");

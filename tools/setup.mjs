// npm run setup: makes .dev.vars with a new random admin key (once) and prints your local admin link.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
const f = new URL("../.dev.vars", import.meta.url);
let key = existsSync(f) && readFileSync(f, "utf8").match(/ADMIN_OWNER_KEY=([0-9a-f]{32,64})/i)?.[1];
if (!key) { key = randomBytes(24).toString("hex"); writeFileSync(f, `ADMIN_OWNER_KEY=${key}\n`, { mode: 0o600 }); console.log("Made .dev.vars with a new admin key."); }
console.log(`\nStart the game:   npm run dev\nPlay:             http://localhost:8787/lofi/\nYour admin site:  http://localhost:8787/admin/#k=${key}\n\nKeep the admin link private: anyone with it can run your game.`);

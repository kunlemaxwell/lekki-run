// Joins a race room on the server and keeps a clock in step with it. One socket per player.
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
// One id per browser tab (kept across reloads of that tab), so two tabs on one computer are two players.
const tab = { get(k) { try { return sessionStorage.getItem(k); } catch { return null; } }, set(k, v) { try { sessionStorage.setItem(k, v); } catch {} } };
let memId = null;
export function playerId() { let id = tab.get("wg-pid") || memId; if (!id) { id = (crypto.randomUUID?.() || String(Math.random()).slice(2)) + ""; tab.set("wg-pid", id); memId = id; } return id; }
export async function createRoom(name) {
  const r = await fetch("/api/rooms", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, laps: 3, isPublic: false }) });
  const d = await r.json(); if (!d.code) throw new Error(d.error || "Could not create a race");
  store.set("wg-host-" + d.code, JSON.stringify(d.hostKey)); return d.code;
}
export function hostKeyFor(code) { try { return JSON.parse(store.get("wg-host-" + code) || '""'); } catch { return ""; } }
// me: { name, car, color }. on: { room(room), snap(cars, now), closed(reason) }
// phone, tablet or computer: shown in the admin site's play stats
export const DEVICE = typeof matchMedia === "function" && matchMedia("(pointer:coarse)").matches ? (Math.min(screen.width, screen.height) < 600 ? "phone" : "tablet") : "computer";
export function joinRoom(code, me, on) {
  let ws = null, offset = 0, synced = false, you = null, tries = 0, dead = false;
  const open = () => {
    const q = new URLSearchParams({ pid: playerId(), name: me.name, car: me.car, color: me.color, v: "2", dev: DEVICE }), hk = hostKeyFor(code); if (hk) q.set("hostKey", hk);
    ws = new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/api/rooms/${code}/ws?${q}`);
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.now) { const o = m.now - Date.now(); offset = synced ? Math.max(offset, o) : o; synced = true; } // the largest value seen is the one with least network delay, so the clock does not jitter
      if (m.t === "welcome") { you = m.you; tries = 0; } else if (m.t === "room") on.room?.(m.room, you); else if (m.t === "snap") on.snap?.(m.cars, m.now); else if (m.t === "notice") on.notice?.(m.text);
    };
    ws.onclose = (e) => { if (dead) return; if (e.code === 4001 || tries++ > 5) { on.closed?.(e.reason || "The connection to the race was lost."); return; } setTimeout(open, 600 * tries); };
  };
  open();
  return {
    send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); },
    now: () => Date.now() + offset, get you() { return you; },
    close() { dead = true; try { ws.close(); } catch {} },
  };
}

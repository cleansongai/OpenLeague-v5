// Built from src/main.ts (GPL-3.0). Edit the .ts source, not this file.
import { OpenLeagueSim } from "../sim/openleague-sim.js";
import { Game } from "./game.js";
import { loadSettings } from "./settings.js";
import { connectLive, makeApi } from "./live.js";
import { watchUpdates } from "./update.js";
const $ = (id) => document.getElementById(id);
const status = $("status"), bar = $("load-bar"), start = $("start");
async function fetchWithProgress(url) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Could not load ${url} (${res.status})`);
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    status.textContent = `Loading physics\u2026 ${(got / 1e6).toFixed(1)} MB`;
    if (total) bar.style.width = `${100 * got / total}%`;
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out.buffer;
}
async function boot() {
  try {
    const bytes = await fetchWithProgress("openleague_sim.wasm"), sim = await OpenLeagueSim.load(bytes);
    let h = 2166136261;
    for (const b of new Uint8Array(bytes)) h = Math.imul(h ^ b, 16777619);
    sim.build = (h >>> 0).toString(36);
    bar.style.width = "100%";
    status.textContent = `Physics ready (${sim.backend}, 120 Hz)`;
    const hot = window.claude?.hot;
    const begin = (saved) => {
      start.disabled = false;
      start.textContent = /join=/.test(location.hash) ? "Join the game" : "Play freeplay";
      start.focus();
      start.addEventListener("click", () => {
        $("intro").hidden = true;
        const canvas = $("view");
        const game = new Game(sim, canvas, $("hud"), $("menu"), loadSettings(saved));
        hot?.snapshot(() => ({ settings: game.getSaved() }));
        const api = makeApi(game);
        window.openleague = { sim, game, api };
        game.start();
        connectLive(game, api);
        const j = /join=([\w-]+)/.exec(location.hash);
        if (j) {
          history.replaceState(null, "", location.pathname + location.search);
          game.join(j[1]);
        }
        canvas.focus();
      }, { once: true });
    };
    const fromData = (d) => begin((d ?? {}).settings ?? {});
    if (hot?.ready) hot.ready(fromData);
    else fromData(hot?.data);
  } catch (e) {
    const msg = e.message ?? String(e);
    status.textContent = /WebAssembly|wasm|Content Security|unsafe-eval/i.test(msg) ? `This viewer blocked WebAssembly, which the physics needs (${msg}). Try opening the page in its own tab.` : `Could not start: ${msg}`;
    console.error(e);
  }
}
boot();
watchUpdates(Number(new URLSearchParams(location.search).get("update-every")) || void 0);

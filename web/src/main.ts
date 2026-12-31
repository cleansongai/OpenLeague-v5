// Boot: download the sim (with progress), then start freeplay on the first click.
import { OpenLeagueSim } from '../sim/openleague-sim.ts';
import { Game } from './game.ts';
import { loadSettings, type Settings } from './settings.ts';
import { connectLive, makeApi } from './live.ts';
import { watchUpdates } from './update.ts';

const $ = (id: string) => document.getElementById(id)!;
const status = $('status'), bar = $('load-bar'), start = $('start') as HTMLButtonElement;

async function fetchWithProgress(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Could not load ${url} (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length;
    status.textContent = `Loading physics… ${(got / 1e6).toFixed(1)} MB`;
    if (total) bar.style.width = `${(100 * got) / total}%`;
  }
  const out = new Uint8Array(got); let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out.buffer;
}

async function boot() {
  try {
    const bytes = await fetchWithProgress('openleague_sim.wasm'), sim = await OpenLeagueSim.load(bytes); let h = 2166136261; for (const b of new Uint8Array(bytes)) h = Math.imul(h ^ b, 16777619); sim.build = (h >>> 0).toString(36); // friends need the same physics
    bar.style.width = '100%';
    status.textContent = `Physics ready (${sim.backend}, 120 Hz)`;
    const hot = (window as unknown as { claude?: { hot?: { snapshot(f: () => unknown): void; ready?(f: (d: unknown) => void): void; data?: unknown } } }).claude?.hot;
    const begin = (saved: Partial<Settings>) => {
      start.disabled = false;
      start.textContent = /join=/.test(location.hash) ? 'Join the game' : 'Play freeplay';
      start.focus();
      start.addEventListener('click', () => {
        $('intro').hidden = true;
        const canvas = $('view') as HTMLCanvasElement;
        const game = new Game(sim, canvas, $('hud'), $('menu'), loadSettings(saved));
        hot?.snapshot(() => ({ settings: game.getSaved() }));
        const api = makeApi(game); (window as unknown as { openleague: unknown }).openleague = { sim, game, api }; // for the console and modders
        game.start(); connectLive(game, api); const j = /join=([\w-]+)/.exec(location.hash); if (j) { history.replaceState(null, '', location.pathname + location.search); game.join(j[1]); }
        canvas.focus();
      }, { once: true });
    };
    const fromData = (d: unknown) => begin(((d as { settings?: Partial<Settings> }) ?? {}).settings ?? {});
    if (hot?.ready) hot.ready(fromData); else fromData(hot?.data);
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    status.textContent = /WebAssembly|wasm|Content Security|unsafe-eval/i.test(msg)
      ? `This viewer blocked WebAssembly, which the physics needs (${msg}). Try opening the page in its own tab.`
      : `Could not start: ${msg}`;
    console.error(e);
  }
}

boot();
watchUpdates(Number(new URLSearchParams(location.search).get('update-every')) || undefined);

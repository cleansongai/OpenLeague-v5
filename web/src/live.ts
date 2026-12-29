// The page API (window.openleague.api) and the live link: when the page is served by mcp/server.ts on your own
// computer, map changes travel both ways, so an AI helper or a script builds while you watch.
import type { Game } from './game.ts';
import { COMMANDS, describe, problems, run, type Draft } from './commands.ts';
import { assetTriangles } from './assets.ts';
import { clampMap, clampPiece, clampZone } from './pieces.ts';
import { backupMap } from './settings.ts';
import { exportMod, importMod, modFromText, modToText, sanitizePhysics } from './mod.ts';

const clean = (d: Partial<Draft>): Draft => ({ name: String(d.name ?? 'My map').slice(0, 60), physics: sanitizePhysics((d.physics ?? {}) as never) as Draft['physics'], map: clampMap(d.map, d.zones), pieces: (d.pieces ?? []).slice(0, 1000).map((p) => clampPiece(p)), zones: (d.zones ?? []).slice(0, 300).map((z) => clampZone(z)) });

export function makeApi(game: Game) {
  const now = (): Draft => structuredClone({ name: game.settings.creative.name, physics: game.settings.creative.physics as Draft['physics'], map: game.settings.creative.map, pieces: game.settings.creative.pieces, zones: game.settings.creative.zones });
  return {
    /** Every build tool, with its settings. */
    commands: () => COMMANDS.map(({ id, title, help, args, place }) => ({ id, title, help, args, place: !!place })),
    /** Run a build tool on the current map, e.g. run('ring_run', { count: 12 }). Returns what it did. */
    run(id: string, args: Record<string, unknown> = {}) { const d = now(), msg = run(d, id, args, { assets: assetTriangles }); game.applyDraft(d); return msg; },
    map: now, describe: () => describe(now()), check: () => problems(now(), { assets: assetTriangles }),
    load(d: Partial<Draft>) { game.applyDraft(clean(d)); },
    picture: (from?: number[], at?: number[]) => game.picture(from, at),
    exportText: async () => modToText(await exportMod(game.settings.creative)),
    async importText(t: string) { this.load(await importMod(modFromText(t)) as unknown as Draft); },
  };
}

/** Connects only when the page came from the local server, which puts a one-time key in the page. */
export function connectLive(game: Game, api: ReturnType<typeof makeApi>) {
  const key = (document.querySelector('meta[name="openleague-live"]') as HTMLMetaElement | null)?.content; if (!key) return;
  const send = (path: string, body: unknown) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-openleague-key': key }, body: JSON.stringify(body) }).catch(() => {});
  const same = (d: Partial<Draft>) => JSON.stringify([d.name, d.physics, d.map, d.pieces, d.zones]); let seen = '', first = true;
  const es = new EventSource(`live/events?key=${encodeURIComponent(key)}`);
  es.addEventListener('map', (e) => { const d = clean(JSON.parse((e as MessageEvent).data)); seen = same(d); if (same(api.map()) !== seen) { if (first) backupMap(game.settings.creative); first = false; game.applyDraft(d); game.say('Map updated by your helper'); } });
  es.addEventListener('picture', (e) => { const q = JSON.parse((e as MessageEvent).data); let url = ''; try { url = api.picture(q.from, q.at); } catch { /* reported as missing */ } send('live/picture', { id: q.id, url }); });
  setInterval(() => { if (game.editing) return; const d = api.map(), s = same(d); if (s !== seen) { seen = s; send('live/map', d); } }, 700); // edits made here
}

// Built from src/live.ts (GPL-3.0). Edit the .ts source, not this file.
import { COMMANDS, describe, problems, run } from "./commands.js";
import { assetTriangles } from "./assets.js";
import { clampMap, clampPiece, clampZone } from "./pieces.js";
import { backupMap } from "./settings.js";
import { exportMod, importMod, modFromText, modToText, sanitizePhysics } from "./mod.js";
const clean = (d) => ({ name: String(d.name ?? "My map").slice(0, 60), physics: sanitizePhysics(d.physics ?? {}), map: clampMap(d.map, d.zones), pieces: (d.pieces ?? []).slice(0, 1e3).map((p) => clampPiece(p)), zones: (d.zones ?? []).slice(0, 300).map((z) => clampZone(z)) });
function makeApi(game) {
  const now = () => structuredClone({ name: game.settings.creative.name, physics: game.settings.creative.physics, map: game.settings.creative.map, pieces: game.settings.creative.pieces, zones: game.settings.creative.zones });
  return {
    /** Every build tool, with its settings. */
    commands: () => COMMANDS.map(({ id, title, help, args, place }) => ({ id, title, help, args, place: !!place })),
    /** Run a build tool on the current map, e.g. run('ring_run', { count: 12 }). Returns what it did. */
    run(id, args = {}) {
      const d = now(), msg = run(d, id, args, { assets: assetTriangles });
      game.applyDraft(d);
      return msg;
    },
    map: now,
    describe: () => describe(now()),
    check: () => problems(now(), { assets: assetTriangles }),
    load(d) {
      game.applyDraft(clean(d));
    },
    picture: (from, at) => game.picture(from, at),
    exportText: async () => modToText(await exportMod(game.settings.creative)),
    async importText(t) {
      this.load(await importMod(modFromText(t)));
    }
  };
}
function connectLive(game, api) {
  const key = document.querySelector('meta[name="openleague-live"]')?.content;
  if (!key) return;
  const send = (path, body) => fetch(path, { method: "POST", headers: { "content-type": "application/json", "x-openleague-key": key }, body: JSON.stringify(body) }).catch(() => {
  });
  const same = (d) => JSON.stringify([d.name, d.physics, d.map, d.pieces, d.zones]);
  let seen = "", first = true;
  const es = new EventSource(`live/events?key=${encodeURIComponent(key)}`);
  es.addEventListener("map", (e) => {
    const d = clean(JSON.parse(e.data));
    seen = same(d);
    if (same(api.map()) !== seen) {
      if (first) backupMap(game.settings.creative);
      first = false;
      game.applyDraft(d);
      game.say("Map updated by your helper");
    }
  });
  es.addEventListener("picture", (e) => {
    const q = JSON.parse(e.data);
    let url = "";
    try {
      url = api.picture(q.from, q.at);
    } catch {
    }
    send("live/picture", { id: q.id, url });
  });
  setInterval(() => {
    if (game.editing) return;
    const d = api.map(), s = same(d);
    if (s !== seen) {
      seen = s;
      send("live/map", d);
    }
  }, 700);
}
export {
  connectLive,
  makeApi
};

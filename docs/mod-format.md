# `.olmod` package format (v1, implemented in `web/src/mod.ts`)

A `.olmod` file is a zip archive. Version 1 (what creative mode exports today):

```
manifest.json
physics/main.json          partial physics config (only changed fields), clamped on import
moves/main.json            custom moves: { jumps, dodge, bots, list: [{ name, key, mode, where, aim, fwd, side, up, keep, pitch, yaw, roll, level, refill, cost, cooldown, uses }] }
arenas/main/map.json       { base: "arena" | "open", sky, killZ, ball, mode: "default" | "trials" | "hide" | "mini",
                             rules: { role: "seek" | "hide", hiders, hideTime, roundTime, game: "coins" | "survive" | "goals" | "sumo" | "knockout" | "bullet", rivals, lives },
                             twists?: { seeker, hunter, powers, faster, grow, freeze, gravity, shove, swap, dark, size }, freeBoost? }
arenas/main/pieces.json    solid pieces: [{kind, x, y, z, rot, pitch, roll, w, l, h, color?, ghost?, lava?, asset?, move?}; kind "road" adds points, bank, rails, closed]
arenas/main/zones.json     gameplay volumes: start checkpoint finish boost launch teleport kill goal trigger ball ballspawn hide coin
arenas/main/assets.json    imported 3D files the map uses: [{id, name, ext}]
arenas/main/assets/*       the files themselves (.glb .fbx .obj .stl); id = first 20 hex digits of the sha256
cars/main/car.json         custom car: base preset, hitbox size, ride height, wheel radii
cars/main/body.glb         optional glTF binary look (visual only; the hitbox decides physics)
modes/main/main.lua        optional Lua game mode (hooks on_start, on_tick, on_goal, on_enter; `ol` API)
```

Planned for later versions: `thumbnail.png`, several cars/arenas per mod, and ONNX bots (desktop only).

Mods can also be shared as text: `OLMOD1:` followed by the zip in base64 (for viewers that block downloads).

## manifest.json

```json
{
  "format": 1,
  "id": "author.mod-name",
  "name": "Mod Name",
  "version": "1.0.0",
  "author": "github-username",
  "license": "CC-BY-4.0",
  "openleague": ">=0.7.0",
  "provides": ["physics", "arena", "car", "mode"],
  "scriptOn": true,
  "files": { "cars/fox/body.glb": "sha256:..." }
}
```

## Rules (enforced by the importer)
- Every file is listed with its sha256 hash, and the loader rejects files that aren't listed or don't match.
- Every value is clamped to a safe range (physics limits in `PHYSICS_LIMITS`, map coordinates within 18,000 uu, at most 1,000 pieces and 300 zones, 64 MB per mod).
- On packaging, the client fingerprints meshes and textures against the user's local AssetKit output and refuses any that match.
- Lua scripts run sandboxed: only base/string/table/math (no load, require, io, os, debug), a per-tick instruction budget, seeded `math.random`, access to the `ol` API only.
- No executables, ever.

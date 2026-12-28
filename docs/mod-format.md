# `.olmod` package format (v1, implemented in `web/src/mod.ts`)

A `.olmod` file is a zip archive. Version 1 (what creative mode exports today):

```
manifest.json
physics/main.json          partial physics config (only changed fields), clamped on import
arenas/main/pieces.json    arena-builder pieces: [{kind, x, y, rot, w, l, h}], kinds: block ramp kicker pillar wall
cars/main/car.json         custom car: base preset, hitbox size, ride height, wheel radii
cars/main/body.glb         optional glTF binary look (visual only; the hitbox decides physics)
modes/main/main.lua        optional Lua game mode (hooks on_start, on_tick, on_goal; `ol` API)
```

Planned for later versions: `thumbnail.png`, several cars/arenas per mod, custom boost pads and goals,
arena visual meshes, and ONNX bots (desktop only).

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
  "openleague": ">=0.5.0",
  "provides": ["physics", "arena", "car", "mode"],
  "scriptOn": true,
  "files": { "cars/fox/body.glb": "sha256:..." }
}
```

## Rules (enforced by the importer)
- Every file is listed with its sha256 hash, and the loader rejects files that aren't listed or don't match.
- Every value is clamped to a safe range (physics limits in `PHYSICS_LIMITS`, piece sizes inside the arena, at most 200 pieces, 16 MB per mod).
- On packaging, the client fingerprints meshes and textures against the user's local AssetKit output and refuses any that match.
- Lua scripts run sandboxed: only base/string/table/math (no load, require, io, os, debug), a per-tick instruction budget, seeded `math.random`, access to the `ol` API only.
- No executables, ever.

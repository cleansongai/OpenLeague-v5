# `.olmod` package format (draft v0)

A `.olmod` file is a zip archive:

```
manifest.json
thumbnail.png            (optional, 16:9)
cars/<id>/body.glb       visual mesh (glTF binary)
cars/<id>/car.json       hitbox preset or custom box, physics overrides, paint slots
arenas/<id>/visual.glb
arenas/<id>/collision.glb  or  collision.json (primitives)
arenas/<id>/arena.json   spawns, goals, boost pads, kill planes
physics/<id>.json        physics preset (partial overrides allowed)
modes/<id>/main.lua      sandboxed game-mode script (or main.wasm)
bots/<id>/...            v2 / desktop only: model.onnx + bot.json, or script bot
```

## manifest.json

```json
{
  "format": 1,
  "id": "author.mod-name",
  "name": "Mod Name",
  "version": "1.0.0",
  "author": "github-username",
  "license": "CC-BY-4.0",
  "openleague": ">=1.0.0",
  "provides": ["car", "arena", "physics", "mode"],
  "entry": { "mode": "modes/main/main.lua" },
  "files": { "cars/fox/body.glb": "sha256:..." }
}
```

## Rules
- Every file is listed with its sha256 hash, and the loader rejects files that aren't listed or don't match.
- On packaging, the client fingerprints meshes and textures against the user's local AssetKit output and refuses any that match.
- Scripts run only in the sandbox: no network, no filesystem, CPU and memory limits, access to the Mod API only.
- No executables, ever.

# OpenLeague v5 — Plan

_Last updated: 2026-12-28_

## 1. Principles

1. **Zero official assets required.** OpenLeague is complete and good-looking with its own art. Official looks are an optional, user-run extra.
2. **Faithful physics.** Target RocketSim-level accuracy or better: a pro should be able to recreate a famous shot.
3. **Everything is moddable.** Cars, hitboxes, physics constants, arenas and game modes all use one package format.
4. **Browser first, desktop second.**
5. **Deterministic from day one.** A fixed 120 Hz tick, where the state depends only on the inputs. This makes replays, shareable shots, bot training and v2 rollback netcode possible.
6. **Stay defensible.** No game code, no game assets in any repo or download, no Psyonix branding. See [LEGAL.md](LEGAL.md).

## 2. Architecture

```
            ┌──────────────── clients ────────────────┐
            │  web (v1)            desktop (v2)        │
            │  renderer · input · camera · UI          │
            │  garage · creative editor · bots         │
            └───────────────┬──────────────────────────┘
                            │  Sim Interface (docs/sim-interface.md)
            ┌───────────────┴──────────────┐
            │  backend A: RocketSim fork   │  ← default now (C++ → WASM / native)
            │  backend B: Rust sim core    │  ← default once parity is proven
            └──────────────────────────────┘
   mods (.olmod)  →  loaded by clients, fed to the sim via the interface
   AssetKit (separate repo, user-run)  →  writes to the local user data folder only
```

**Sim strategy (option C):** ship RocketSim now and swap in the Rust core later. Nothing outside `sim/` may depend on RocketSim directly. The swap happens when either:
- the Rust core passes the parity suite (§6), or
- RocketSim becomes unusable for licensing or legal reasons. See the RocketSim author's notice in LEGAL.md.

## 3. Repo layout

| Path | Contents |
|---|---|
| `sim/interface/` | C ABI header + TypeScript/Rust bindings for the sim interface |
| `sim/rocketsim/` | RocketSim fork (git submodule), WASM + native builds |
| `sim/rust-core/` | Native Rust sim (from the earlier OpenLeague work) |
| `web/` | Browser client: renderer, input, UI, garage, editor, built-in bots |
| `desktop/` | v2 desktop shell (wraps `web/` plus native sim and bot bridge) |
| `bots/` | Built-in bots; later the bot SDK and local bot bridge |
| `assets/` | Original art (CC BY-SA 4.0) |
| `docs/` | Specs |
| _separate repo_ `openleague-assetkit` | User-run extractors |
| _separate repo_ `openleague-mods` | Mod directory index (v1.x) |

## 4. Roadmap

### Phase 0: Foundations
- [x] Choose licenses: GPL-3.0 for code, CC BY-SA 4.0 for art, plus a mod exception (draft)
- [x] Confirm RocketSim's license: standard MIT, no extra clauses, compatible with GPL-3.0; notice kept in THIRD_PARTY_NOTICES.md
- [ ] Get the mod exception reviewed before v1
- [ ] Trademark sanity check on the name "OpenLeague"

### Phase 1: Sim in the browser ✅ (2026-12-28)
- [x] Sim interface (`sim/interface/ol_sim.h`) plus TypeScript bindings (`web/sim/openleague-sim.ts`)
- [x] RocketSim fork as a pristine submodule plus 4 build-time patches (`sim/rocketsim/patches/`)
- [x] OpenLeague's own generated arena collision (no game files)
- [x] RocketSim → WASM via the WASI SDK (1.1 MB, ~260× real time for a 2v2 in Node). Single-threaded for now.
- [x] Deterministic 120 Hz: reproducible runs, bit-exact snapshot/restore, **native x86-64 == WASM bit for bit**
- [x] Replay format v1 (`docs/replay-format.md`) and a golden replay test across platforms
- [x] CI: `.github/workflows/sim.yml`
- Notes for later: report the solver-timestep first-tick issue upstream; tune the arena ramp radius in Phase 2;
  the parity harness (§6) can reuse the golden replays.

### Phase 2: Web client (playable freeplay) — first playable ✅ (2026-12-28)
- [x] three.js renderer (WebGL2). WebGPU later.
- [x] Keyboard + mouse + gamepad (standard mapping), air roll on powerslide, keyboard rebinding
- [x] Ball cam / car cam with the usual default settings (110 FOV, 270 distance, 110 height, -3°, 0.45 stiffness)
- [x] Original car (sized from the sim hitbox), ball, arena, boost pads. No game assets.
- [x] HUD: boost, speed, supersonic, score, toasts, controls card
- [x] Freeplay, kickoffs, goals + auto reset, ball pop, ball prediction, simple bot opponent
- [x] Pause + rewind 30 s (snapshots + recorded inputs) and "play from here"
- [x] Headless browser test (`web/test_browser.py`)
- [ ] Save/load replay files from the client, replay camera
- [x] Camera settings (FOV, distance, height, angle, stiffness)
- [ ] Controller rebinding, deadzone setting
- [ ] Tune the arena ramp radius and car visuals against reference footage

### Phase 3: Basic garage ✅ first version (2026-12-28)
- [x] 6 bodies, one per hitbox preset; the body picks the physics hitbox
- [x] Modelled cars: Pivot, Slab, Blade, Arrow, Brick (source STLs in `assets/source/cars`, simplified GLBs in `web/assets/cars`); wheels sit in each model's arches
- [ ] A modelled Hybrid (still the procedural placeholder); materials for glass and lights
- [x] Paint shades (team colour kept), accent colour, wheels, boost flame colours, decals (stripe / twin / none)
- [x] Live 3D turntable preview; loadout saved in the browser
- [ ] Decals for modelled bodies, custom paint picker
- [ ] Load garage items from mods (Phase 5 `.olmod` cars)

### Phase 4: Built-in bots ✅ (2026-12-28)
- [x] Rule-based bots in `web/src/bots.ts`: Rookie / Pro / All-Star (ball-path intercepts, arrival timing, shots, front flips, speed flips, All-Star aerials, landing recovery, unstick)
- [x] Team play: first-to-ball attacks, others shadow; 1v1, 2v2, 3v3 matches with bot teammates and opponents
- [x] Match rules: 3 s kickoff countdown, 2/5/10 min clock, sudden-death overtime, rematch
- [x] Headless tests (`web/sim/bots_test.ts`): 24 fixed shooting drills per tier (Pro 18, All-Star 17, Rookie 2), All-Star beats Rookie head to head, no roof landings, no stuck bots, deterministic
- [ ] All-Star is only marginally better than Pro: needs smarter shot selection, better aerials, boost management
- [ ] Trained neural bot (ONNX)

### Phase 5: Creative mode ✅ first version (2026-12-28)
- [x] Sim API v1: `ol_set_config` (live physics), `ol_add_car_custom` (custom hitbox), `ol_add_static_mesh` (arena pieces). All rebuild the arena in canonical order so edits stay deterministic and rollback-exact; snapshots carry config and pieces (`sim/tests/creative.c`, native == WASM)
- [x] Physics panel: 7 presets + 10 sliders + flags, applied live
- [x] Car builder: hitbox size, ride height, wheel radii from any base body; import a .glb look fitted to the hitbox; hitbox outline in the preview
- [x] Arena builder: replaced by the in-world map editor (see Phase 6)
- [x] Lua game modes (fengari, sandboxed: safe libs only, instruction budget, seeded random) with 3 examples (`web/sim/script_test.ts`)
- [x] `.olmod` export/import (zip + sha256 manifest, value clamping, no executables), copy/paste as text, official-asset fingerprint refusal hook (`openleague.official-fingerprints`, filled by AssetKit later)
- [ ] Rewind with scripts (needs script state in snapshots)
- [ ] Mod thumbnails

### Phase 6: Map making ✅ first version (2026-12-28)
Goal: beat the UDK + Kismet + map-loader workflow for custom map makers.
- [x] In-world editor (`web/src/editor.ts`): fly camera, move/rotate/scale handles, snapping, undo/redo, Tab to play instantly
- [x] Drop in .glb/.fbx/.obj/.stl with automatic collision; `UCX_`/`_nocol`/`OL_*` object names (`web/src/assets.ts`)
- [x] Open worlds without the stadium; moving and spinning pieces that cars ride, bit-exact under rollback (`sim/tests/movers.c`)
- [x] Zones: start, checkpoint, finish, boost, launcher, teleport, reset, goal, script trigger; course clock, splits, best-run ghost
- [x] Skyline Run and Freestyle Park, made from the same parts; an autopilot finishes Skyline Run in tests (`web/sim/maps_test.ts`)
- [x] Car materials: glass, lights, trim, shader decals, clean rims
- [x] Extra balls with per-ball physics and models, ball spawners, clear buttons, shape tooltips (`sim/tests/balls.c`, `web/test_balls_browser.py`)
- [x] Drag-to-place from the palette and sliding along surfaces, with snapping to neighbours (`web/src/snap.ts`)
- [x] Four game modes with nine templates: Default, Time Trials, Hide and Seek (bots that hide, search and chase on any map: `web/src/nav.ts`, `web/src/rounds.ts`), MiniGame (coins, survive, goal rush). `web/sim/rounds_test.ts`, `web/test_modes_browser.py`
- [x] Four build modes over one shared command layer (`web/src/commands.ts`): Rings & Races, Sports & Goals, Party Arenas, Twists. Smooth roads, lava, sumo with bots. `web/sim/build_test.ts`, `web/test_build_browser.py`
- [x] Seeker ball (bots defend against it) and power-ups (bots use them): `web/src/homing.ts`, `web/src/powers.ts`
- [x] MCP server and local HTTP API with a live link to the open game (`mcp/server.ts`, `docs/mcp.md`)
- [x] Hands-on editor tutorial in three levels (`web/src/lessons.ts`, `web/src/tutorial.ts`, `web/test_tutorial_browser.py`)
- [x] Editor HUD: tool rail with number keys, picture inventory in tabs, a right panel only when there's something to show, live mirror mode, box select, paint, erase, saved parts (`web/src/inventory.ts`, `web/src/mirror.ts`, `web/sim/mirror_test.ts`, `web/test_hud_browser.py`)
- [x] Everything in the stadium presets can be edited: the main ball with full physics (three new `ol_config` fields), and the stadium as separate parts that match the built-in one (`web/src/stadium.ts`, `web/src/mainball.ts`, `web/sim/stadium_test.ts`, `web/test_stadium_browser.py`)
- [ ] Content packs: extra cars, map sets and themes as ordinary `.olmod` mods you switch on. One program, free packs, no separate editor. Waiting for the go-ahead
- [x] Knockout: attack, block, grab and throw, lives, shrinking safe zone, bots, three templates and an arena builder (`web/src/knockout.ts`, `web/sim/knockout_test.ts`)
- [x] Online play with friends: a code or two blocks of text, up to eight, matches, Knockout and free driving on the host's map ([docs/online.md](docs/online.md), `web/test_online_browser.py`)
- [x] Bullet Ball on Rocket League's rules: attack, freeze, grab, last car standing, bots, two templates and an arena builder (`web/src/bullet.ts`)
- [x] Custom moves: extra dodges, dodge strength and up to six moves made of sliders, for people and bots, online too (`web/src/moves.ts`, `web/sim/bullet_test.ts`, `web/test_bullet_browser.py`)
- [x] Auto-updates: `play.py` keeps a local copy current from the `play` branch (`web/release.sh`, `web/test_update.py`)
- [ ] Custom moves in the MCP server and Lua scripts
- [ ] Online: Hide and Seek, sumo, coins and race clocks; imported car models; a relay for strict networks
- [ ] Curved path movers
- [ ] Per-map leaderboards and thumbnails in the mod directory

### → v1.0 release = Phases 0–5, with AssetKit available as an optional download

### v1.x: Mod directory (free hybrid)
- Mods live in creators' own GitHub repos as Release assets
- `openleague-mods` index repo: one small JSON entry per mod; submit by PR
- GitHub Actions check each PR: schema, hash, size and script API checks
- Static browse site on GitHub Pages; in-game browser reads `index.json` from a CDN
- Likes and comments with giscus (GitHub Discussions)
- "Publish from editor": sign in with GitHub through a tiny Cloudflare Worker (free tier)

### v2
- **Desktop app:** native sim build, local file access, better performance
- **Custom bots (desktop only):**
  - Model bots: `.onnx` plus a manifest declaring a standard observation layout and action format. A `pt → onnx` converter script ships with the bot SDK.
  - Script bots: sandboxed Lua/WASM
  - External bots: `.exe` or Python programs as separate local processes over the bot bridge. Aim for RLBot compatibility. Never shareable through the directory.
- **Multiplayer, next step:** dedicated servers and UDP on desktop (host-run games over WebRTC already work)
- **Rust core becomes the default backend** once it passes parity

## 5. AssetKit (separate repo, optional, user-run)

- **Arena collision:** reuse or wrap the existing community dumpers (RLArenaCollisionDumper / VirxEC's rl_arena_collision_dumper)
- **Arena and car visual meshes:** read from the user's own install
- **Garage items:** limited scope (bodies, default decals) or items the user owns. No "unlock everything".
- **Physics constants:** no extractor. Use published sources (RocketSim, RLBot wiki) and measure from replays.
- **Runs locally:** as a CLI, and in the browser through the File System Access API (the user picks their RL folder; nothing is uploaded)
- **Output:** the local user data folder, tagged with the game build and a hash. The client loads it as an overlay pack.
- **Decryption:** read keys from the user's own install at runtime, never hardcode them. Get legal review before release (DMCA §1201 risk).

## 6. Rust core parity harness

- Run both backends through the sim interface with identical inputs
- Scenario corpus: kickoffs, aerials, wall and ceiling play, flips, dodges, demos, ball/goal/post contacts, and recorded replays
- Per-tick tolerances for position, velocity, angular velocity and boost
- Rust becomes the default when it stays within tolerance across the corpus for N consecutive builds

## 7. Mod safety and legal guardrails

- On packaging, fingerprint every mesh and texture against the user's own AssetKit output, and refuse to package anything that matches
- Mod scripts run sandboxed: no network, no filesystem, CPU and memory limits
- The directory accepts only data, sandboxed scripts and ONNX bots. Never executables.

## 8. Open questions
1. Garage scope for v1: which items and customizations?
2. Art direction for the original cars and arena
3. AssetKit details: formats, which game versions to support, UX
4. Desktop shell: Tauri? Electron? Native Rust?
5. Scripting language: Lua vs WASM-only vs both
6. Observation and action standards for model bots

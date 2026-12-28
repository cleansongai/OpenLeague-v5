# sim/

The OpenLeague physics layer: one C interface ([`interface/ol_sim.h`](interface/ol_sim.h)) with swappable backends.
Today the backend is a patched [RocketSim](https://github.com/ZealanL/RocketSim) (MIT). Later it will be the native Rust core.

## Build and test

```bash
git submodule update --init
sim/build.sh native                                   # build/native/{determinism,golden}
./build/native/determinism                            # determinism + rollback test (1 min 2v2)
./build/native/golden verify sim/tests/golden/kickoff_2v2_20s.olreplay $(jq -r '.[0].hash' sim/tests/golden/golden.json)

export WASI_SDK_PATH=/path/to/wasi-sdk-25.0           # https://github.com/WebAssembly/wasi-sdk/releases
sim/build.sh wasm                                     # build/wasm/openleague_sim.wasm (~1.1 MB)
node --experimental-strip-types web/sim/test.ts build/wasm/openleague_sim.wasm
node sim/tests/run_wasi.mjs build/wasm/determinism_wasm.wasm   # must print the same FINAL_HASH as native
```

`sim/test.sh` runs all of the above. CI (`.github/workflows/sim.yml`) runs it on every push.

## What's guaranteed

| Property | How it's tested |
|---|---|
| Same inputs → same result, every run | `determinism`: two instances, 7200 ticks, hashes compared every 60 ticks |
| Bit-exact snapshot/restore (rollback) | `determinism`: 9 snapshots (dense around ball touches), each restored in place and into a fresh instance, replayed to the end |
| Native x86-64 == WebAssembly, bit for bit | same `FINAL_HASH` from both builds; golden replay recorded natively, replayed in WASM via the TS API |
| Creative edits (live physics, pieces, custom cars) stay deterministic and rollback-exact, native == WASM | `creative`: same `CREATIVE_HASH` from both builds |
| Reading state never changes the sim | golden recorder reads state every tick; verifier never does; hashes match |

## Arena

RocketSim normally loads collision meshes dumped from the game. OpenLeague never does that by default:
[`rocketsim/arena_gen.cpp`](rocketsim/arena_gen.cpp) generates its own soccar arena (back walls, goals, 45° corners,
curved floor and ceiling ramps) from published dimensions. The ramp radius (256 uu) is an OpenLeague design value
and will be tuned against reference footage in Phase 2. The optional AssetKit can later supply official meshes
from the player's own install.

## Patches to RocketSim (`rocketsim/patches/`, applied at build time; the submodule stays pristine)

| Patch | Why |
|---|---|
| `0001-deterministic-portable-rng` | Upstream seeds its RNG from the wall clock and uses `std::default_random_engine`/`std::shuffle`, which differ between standard libraries. Now a fixed-seed `std::minstd_rand`, explicit Fisher–Yates, kickoff and snapshot order by car ID, and demo respawns seeded from state. |
| `0002-wasm-support` | No exceptions or `std::mutex` in single-threaded WASM: abort with a message instead of throwing, no-op init mutex. |
| `0003-broadphase-unique-ids` | RocketSim's custom broadphase never assigned Bullet's `m_uniqueId`, so Bullet's deterministic contact ordering had nothing to sort by. |
| `0005-fix-car-mass-mutator` | Upstream bug: changing car mass at runtime set the cars to the *ball's* mass. |
| `0004-bullet-scalar-only-option` | `OL_SCALAR_ONLY` turns off Bullet's SSE/NEON paths, which sum in a different order than the scalar code WASM runs. |

## Other determinism measures (in `ol_rocketsim.cpp` / `CMakeLists.txt`)

- **Portable math:** `sinf`, `cosf`, `asinf`, `acosf`, `atan2f` and `powf` come from vendored musl (`third_party/musl-math`, MIT), linked ahead of the platform libm, with compiler builtins for them disabled. glibc, macOS and WASI otherwise differ in the last bits.
- **No FMA contraction, no fast-math.**
- **Canonical contact order:** Bullet's `m_deterministicOverlappingPairs`.
- **Solver timestep set at creation:** Bullet only sets `solverInfo.m_timeStep` inside `stepSimulation`, but RocketSim's wheel pushback reads it earlier in the tick, so a new arena's first tick used 1/60 s. (Worth reporting upstream.)
- **Creative edits are rebuilds:** `ol_set_config`, `ol_add_static_mesh` and big custom cars rebuild the arena from an exact snapshot in one fixed order (arena, config, pieces, cars), so live edits can't change Bullet's object order. The broadphase cell size grows only when a big ball or car needs it (default arenas are unchanged).
- **Exact snapshots:** RocketSim's `Serialize()` round-trips through uu↔Bullet unit conversion and drops wheel state. `ol_snapshot` stores raw rigid bodies, wheels, vehicle friction arrays and shape AABB caches, with pointers stored as IDs. Snapshots are tied to the same build; files use replays (`docs/replay-format.md`).

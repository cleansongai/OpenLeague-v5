# Sim Interface (v1)

The only boundary between the clients (web, desktop, bots, editor) and the physics backends (RocketSim fork, Rust core). Clients must not include backend headers.

## Rules
- Fixed tick: **120 Hz**. `step()` advances whole ticks only and never reads wall-clock time.
- **Deterministic:** the same config, state and input sequence produce the same output on the same backend and build.
- Units: Unreal units (uu), uu/s and radians, matching the community references.
- All state can be serialized, so snapshots, replays and rollback work.

## C ABI (v1, implemented)

The real header is [`sim/interface/ol_sim.h`](../sim/interface/ol_sim.h); TypeScript bindings are
[`web/sim/openleague-sim.ts`](../web/sim/openleague-sim.ts).

| Group | Functions |
|---|---|
| Setup | `ol_init`, `ol_config_default`, `ol_create`, `ol_destroy`, `ol_add_car`, `ol_remove_car`, `ol_reset_kickoff` |
| Ticking | `ol_set_input`, `ol_step` |
| Reading | `ol_get_state` (no side effects), `ol_poll_events` (goal / bump / demo), `ol_state_hash` (same on every platform) |
| Writing | `ol_set_ball`, `ol_set_car` (freeplay, training packs) |
| Rollback | `ol_snapshot`, `ol_restore` (bit-exact, same build only) |
| Online | `ol_get_motion`, `ol_set_motion` (positions, speeds and jump state only: about 3 KB for six cars and four balls; close, not bit-exact) |
| Creative (v1) | `ol_set_config`, `ol_get_config`, `ol_add_car_custom`, `ol_add_static_mesh`, `ol_clear_static_meshes` |
| Rendering | `ol_arena_mesh_tri_count`, `ol_arena_mesh_verts`, `ol_get_pads`, `ol_get_hitbox` |

Determinism is tested natively and in WebAssembly, and the two builds are bit-identical. See [`sim/README.md`](../sim/README.md).

## Physics presets
Every constant both backends support (gravity, boost acceleration, max speeds, jump impulses, flip torques, ball radius and mass, restitution, hitbox dimensions and so on) is set through `ol_config` / `ol_car_config` from a preset file. The default preset matches the reference values; mods override individual fields.

## Open worlds and moving pieces
`OL_MODE_VOID` has no stadium: the static meshes are the world. The broadphase grid sizes itself to the map (up to
20,000 uu from the origin). `ol_add_mover` adds a piece whose pose is a pure function of the tick, so snapshots store
only its definition and rollback stays exact. Wrap many edits in `ol_begin_edit` / `ol_end_edit` to rebuild once.
RocketSim changes for this are in `patches/0006-moving-arena-pieces.patch`; stadium physics are unchanged (golden hash).

## Extra balls
`ol_add_ball` adds a ball with its own physics to a fixed pool (64 at most) while the map is being set up;
`ol_set_extra_ball` switches one on or off. Balls that are off stay in the world, parked with contacts disabled, so the
object order never changes and rollback stays exact. `ol_enable_ball(sim, 0)` takes the main ball out of play.
A car touching two balls in the same tick gives the extra hit impulse to only one of them.

# Replay format `.olreplay` (draft v1)

A replay is the starting setup plus every car's input for every tick. Because the sim is deterministic and
bit-identical across platforms (native x86-64 and WebAssembly are tested against each other), replaying the
inputs reproduces the match exactly anywhere.

All integers are little-endian.

| Offset | Type | Field |
|---|---|---|
| 0 | char[4] | magic `OLRP` |
| 4 | u32 | version (1) |
| 8 | u32 | sim API version (`OL_API_VERSION`) |
| 12 | u32 | mode (`ol_mode`) |
| 16 | i32 | kickoff seed |
| 20 | u32 | tick count `T` |
| 24 | u32 | car count `N` |
| 28 | N × (u32 hitbox, u32 team) | cars, in the order they were added (IDs 1..N) |
| … | T × N × `ol_input` (24 bytes) | inputs, tick-major, cars in ID order |

`ol_input` = 5 × f32 (throttle, steer, pitch, yaw, roll) + 4 × u8 (jump, boost, handbrake, padding).

v1 uses the default physics preset. A later version will embed the `ol_config` (or a mod reference) so
replays of custom physics work too.

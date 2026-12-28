# Car models (source)

Original OpenLeague car models, provided by the project owner as STL (millimetres).

| Car | Body | Wheel | Physics hitbox |
|---|---|---|---|
| Pivot | `pivot_body.stl` | `pivot_wheel.stl` | Octane class (0) |
| Slab | `slab_body.stl` | `slab_wheel.stl` | Dominus class (1) |
| Blade | `blade_body.stl` | `blade_wheel.stl` | Plank class (2) |
| Arrow | `arrow_body.stl` | `arrow_wheel.stl` | Breakout class (3) |
| Brick | `brick_body.stl` | `brick_wheel.stl` | Merc class (5) |

Conventions: body origin on the ground under the car's centre, Z up, nose toward -Y. Wheel origin at the hub,
axle along X, rim face toward +X (one wheel per car; the game places four and mirrors the left side).

`convert.py` builds the game files in `web/assets/cars/<name>/{body,wheel}.glb`: simplified for the browser
(about 14k triangles per body), converted to game units (1 uu = 1 cm) and car space (+x forward, +y up, +z right).

```bash
gunzip -k *.stl.gz && pip install trimesh fast-simplification && python3 convert.py . ../../../web/assets/cars
```

The game centres each body on its hitbox's axles and puts the visual wheels in the model's own arches
(arch centres measured from the bodies), sized to the physics wheel radius. STL carries no colour, so the
body takes the garage paint, and wheels are split into tyre and rim by radius for their materials.

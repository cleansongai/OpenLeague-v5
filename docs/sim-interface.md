# Sim Interface (draft v0)

The only boundary between the clients (web, desktop, bots, editor) and the physics backends (RocketSim fork, Rust core). Clients must not include backend headers.

## Rules
- Fixed tick: **120 Hz**. `step()` advances whole ticks only and never reads wall-clock time.
- **Deterministic:** the same config, state and input sequence produce the same output on the same backend and build.
- Units: Unreal units (uu), uu/s and radians, matching the community references.
- All state can be serialized, so snapshots, replays and rollback work.

## C ABI (sketch)

```c
typedef struct ol_sim ol_sim;

typedef struct { float throttle, steer, pitch, yaw, roll;
                 uint8_t jump, boost, handbrake; } ol_input;

ol_sim*  ol_create(const ol_config* cfg);        // mode, gravity, physics preset, mutators
void     ol_destroy(ol_sim*);
int      ol_load_arena(ol_sim*, const ol_mesh* collision, size_t n);
uint32_t ol_add_car(ol_sim*, const ol_car_config* car, uint8_t team);
void     ol_remove_car(ol_sim*, uint32_t car_id);
void     ol_set_inputs(ol_sim*, const ol_input* inputs, size_t n_cars);
void     ol_step(ol_sim*, uint32_t ticks);
size_t   ol_get_state(const ol_sim*, ol_state* out);   // ball, cars, boost pads, tick
int      ol_set_state(ol_sim*, const ol_state* in);     // rollback / freeplay resets
size_t   ol_serialize(const ol_sim*, uint8_t* buf, size_t cap);
int      ol_deserialize(ol_sim*, const uint8_t* buf, size_t len);
void     ol_set_event_cb(ol_sim*, ol_event_cb cb, void* user); // goal, touch, demo, pad pickup
const char* ol_backend_name(void);               // "rocketsim" | "rust-core"
```

Bindings: TypeScript (WASM) for `web/`, Rust for `sim/rust-core` tests and `desktop/`.

## Physics presets
Every constant both backends support (gravity, boost acceleration, max speeds, jump impulses, flip torques, ball radius and mass, restitution, hitbox dimensions and so on) is set through `ol_config` / `ol_car_config` from a preset file. The default preset matches the reference values; mods override individual fields.

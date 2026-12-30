/*
 * OpenLeague Sim Interface v0
 * The only boundary between clients (web, desktop, bots, editor) and a physics backend.
 * See docs/sim-interface.md. Plain C ABI so it binds to WASM, Rust and C++ alike.
 *
 * Rules:
 *  - Fixed tick rate: 120 Hz. ol_step() advances whole ticks and never reads wall-clock time.
 *  - Deterministic: same config + state + input sequence => same result (same backend & build).
 *  - Units: Unreal units (uu), uu/s, rad/s. Z is up. Blue team defends -Y.
 */
#ifndef OL_SIM_H
#define OL_SIM_H

#include <stdint.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

#define OL_API_VERSION 1
#define OL_TICK_RATE   120
#define OL_MAX_CARS    8
#define OL_MAX_PADS    64
#define OL_MAX_EVENTS  64
#define OL_MAX_MOVERS  64
#define OL_MAX_BALLS   64

#ifdef __wasm__
#define OL_EXPORT(name) __attribute__((export_name(#name)))
#else
#define OL_EXPORT(name)
#endif

typedef struct ol_sim ol_sim;

typedef enum { OL_MODE_SOCCAR = 0, OL_MODE_VOID = 1 } ol_mode;
typedef enum { OL_TEAM_BLUE = 0, OL_TEAM_ORANGE = 1 } ol_team;

/* Hitbox presets (community-standard dimensions). */
typedef enum {
    OL_HITBOX_OCTANE = 0, OL_HITBOX_DOMINUS = 1, OL_HITBOX_PLANK = 2,
    OL_HITBOX_BREAKOUT = 3, OL_HITBOX_HYBRID = 4, OL_HITBOX_MERC = 5
} ol_hitbox;

/* Physics preset. ol_config_default() fills reference values; mods override fields. */
typedef struct {
    uint32_t mode;               /* ol_mode */
    float gravity_z;             /* uu/s^2 (negative = down) */
    float car_mass;
    float ball_mass;
    float ball_radius;
    float ball_max_speed;
    float ball_drag;
    float jump_accel;
    float jump_immediate_force;
    float boost_accel_ground;
    float boost_accel_air;
    float boost_used_per_second;
    float car_spawn_boost;
    float ball_hit_force_scale;
    float bump_force_scale;
    uint8_t unlimited_flips;
    uint8_t unlimited_double_jumps;
    uint8_t demos_enabled;
    uint8_t _pad0;
    float ball_restitution;      /* bounce off the arena */
    float ball_friction;
    float ball_gravity_scale;    /* times gravity_z, for the ball alone */
} ol_config;

typedef struct {
    float throttle, steer, pitch, yaw, roll; /* -1..1 */
    uint8_t jump, boost, handbrake, _pad;
} ol_input;

/* Rigid body. rot = forward, right, up basis vectors (world space). */
typedef struct {
    float pos[3];
    float vel[3];
    float ang_vel[3];
    float rot[9];
} ol_body;

typedef struct {
    uint32_t id;
    uint8_t team, on_ground, has_jumped, has_double_jumped;
    uint8_t has_flipped, is_demoed, is_supersonic, _pad;
    float boost;          /* 0..100 */
    ol_body body;
} ol_car_state;

typedef struct {
    uint64_t tick;
    ol_body ball;
    uint32_t n_cars;
    uint32_t n_pads;
    ol_car_state cars[OL_MAX_CARS];
    uint8_t pad_active[OL_MAX_PADS];
    float pad_cooldown[OL_MAX_PADS];
} ol_state;

/* Car geometry for rendering (uu). Wheel offsets are for one side; the other side mirrors Y. Car local axes: +X forward, +Y left, +Z up (RocketSim convention). */
typedef struct {
    float hitbox_size[3];        /* full size, not half */
    float hitbox_offset[3];      /* offset of the hitbox from the car origin (centre of mass) */
    float front_wheel_radius, front_suspension_rest;
    float front_wheel_offset[3];
    float back_wheel_radius, back_suspension_rest;
    float back_wheel_offset[3];
} ol_hitbox_info;

typedef struct {
    float pos[3];
    uint32_t is_big;
} ol_pad_info;

typedef enum { OL_EVENT_GOAL = 1, OL_EVENT_BUMP = 2, OL_EVENT_DEMO = 3 } ol_event_type;

typedef struct {
    uint32_t type;      /* ol_event_type */
    uint32_t a, b;      /* GOAL: a = scoring team. BUMP/DEMO: a = bumper id, b = victim id */
    uint64_t tick;
} ol_event;

/* Motion of a moving arena piece: a pure function of the tick, so it replays and rolls back exactly.
 * Position = origin + travel * (0.5 - 0.5 cos(2 pi (tick + travel_phase) / travel_period)): it eases from
 * origin to origin + travel and back once per period. It also turns about `axis` (world space) once per
 * |spin_period| ticks, reversed if negative. A period of 0 turns that part off; otherwise 12 ticks or more. */
typedef struct {
    float origin[3], travel[3], axis[3];
    uint32_t travel_period, travel_phase;
    int32_t spin_period;
} ol_motion;

/* Physics of an extra ball. gravity_scale multiplies the arena's gravity; the rest mirror ol_config's ball_* fields. */
typedef struct {
    float radius, mass, max_speed, drag, restitution, friction, hit_force_scale, gravity_scale;
} ol_ball_config;
typedef struct { uint32_t active; ol_body body; } ol_ball_state;

/* One-time global init. Loads OpenLeague's own arena collision (no game files). 0 = ok. */
OL_EXPORT(ol_init)            int         ol_init(void);
OL_EXPORT(ol_backend_name)    const char* ol_backend_name(void);
OL_EXPORT(ol_api_version)     int         ol_api_version(void);

OL_EXPORT(ol_config_default)  void        ol_config_default(ol_config* out, uint32_t mode);
OL_EXPORT(ol_create)          ol_sim*     ol_create(const ol_config* cfg);
OL_EXPORT(ol_destroy)         void        ol_destroy(ol_sim* sim);

OL_EXPORT(ol_add_car)         int32_t     ol_add_car(ol_sim* sim, uint32_t hitbox, uint32_t team); /* id or -1 */
OL_EXPORT(ol_remove_car)      int         ol_remove_car(ol_sim* sim, uint32_t car_id);
OL_EXPORT(ol_set_input)       int         ol_set_input(ol_sim* sim, uint32_t car_id, const ol_input* in);
OL_EXPORT(ol_step)            void        ol_step(ol_sim* sim, uint32_t ticks);
OL_EXPORT(ol_reset_kickoff)   void        ol_reset_kickoff(ol_sim* sim, int32_t seed); /* deterministic for seed >= 0 */

OL_EXPORT(ol_get_state)       void        ol_get_state(ol_sim* sim, ol_state* out);
OL_EXPORT(ol_set_ball)        void        ol_set_ball(ol_sim* sim, const ol_body* ball);
OL_EXPORT(ol_set_car)         int         ol_set_car(ol_sim* sim, uint32_t car_id, const ol_car_state* car);

/* Bit-exact snapshot for rollback and replay scrubbing. Same build only (raw physics state);
 * for files, save a replay (initial snapshot + per-tick inputs) instead.
 * ol_snapshot returns bytes needed; call with buf=NULL to size. ol_restore: 0 ok, <0 error. */
OL_EXPORT(ol_snapshot)        size_t      ol_snapshot(ol_sim* sim, uint8_t* buf, size_t cap);
OL_EXPORT(ol_restore)         int         ol_restore(ol_sim* sim, const uint8_t* buf, size_t len);
/* Light state for online play: only what moves (ball, cars with their timers and controls, extra balls, pads, tick),
 * no map or config. Applying it doesn't rebuild anything, so it is cheap enough for every packet, but unlike a
 * snapshot it leaves out contact caches: close to exact, not bit-exact. Same build and same cars and balls only.
 * ol_get_motion returns bytes needed (buf=NULL to size). ol_set_motion: 0 ok, <0 error (nothing changed). */
OL_EXPORT(ol_get_motion)      size_t      ol_get_motion(ol_sim* sim, uint8_t* buf, size_t cap);
OL_EXPORT(ol_set_motion)      int         ol_set_motion(ol_sim* sim, const uint8_t* buf, size_t len);
OL_EXPORT(ol_state_hash)      uint64_t    ol_state_hash(ol_sim* sim); /* FNV-1a of ol_state; same on every platform */

/* Events since last poll (oldest first). Returns count written. */
OL_EXPORT(ol_poll_events)     uint32_t    ol_poll_events(ol_sim* sim, ol_event* out, uint32_t cap);

/* Creative mode. Each of these rebuilds the arena in canonical order from an exact snapshot, so live
 * edits stay deterministic and rollback-safe. Snapshots carry the config and the pieces.
 * ol_set_config: change physics (same mode). ol_add_car_custom: car with a custom hitbox and wheels
 * (sizes 10..400 uu, wheel radius 4..60). ol_add_static_mesh: add a collision piece (triangle soup, uu,
 * tri_count * 9 floats). Return 0 / car id on success, < 0 on error. */
OL_EXPORT(ol_set_config)      int         ol_set_config(ol_sim* sim, const ol_config* cfg);
OL_EXPORT(ol_get_config)      void        ol_get_config(ol_sim* sim, ol_config* out);
OL_EXPORT(ol_add_car_custom)  int32_t     ol_add_car_custom(ol_sim* sim, const ol_hitbox_info* hitbox, uint32_t team);
OL_EXPORT(ol_add_static_mesh) int         ol_add_static_mesh(ol_sim* sim, const float* tris, uint32_t tri_count);
/* Clears static meshes and movers. */
OL_EXPORT(ol_clear_static_meshes) int     ol_clear_static_meshes(ol_sim* sim);
/* Moving piece: triangles are relative to motion.origin. Cars ride it, and it pushes cars and the ball. */
OL_EXPORT(ol_add_mover)       int         ol_add_mover(ol_sim* sim, const float* tris, uint32_t tri_count, const ol_motion* motion);
/* Extra balls, on top of the main one. They are a fixed pool: add them while setting up the map, then switch
 * them on and off with ol_set_extra_ball. An inactive ball is parked out of the way and touches nothing.
 * Radius 10..500 uu, mass 0.1..10000. Returns the ball's index (from 0) or a negative error. */
OL_EXPORT(ol_add_ball)        int32_t     ol_add_ball(ol_sim* sim, const ol_ball_config* cfg, const ol_ball_state* start);
OL_EXPORT(ol_set_extra_ball)  int         ol_set_extra_ball(ol_sim* sim, uint32_t index, const ol_ball_state* state);
OL_EXPORT(ol_get_balls)       uint32_t    ol_get_balls(ol_sim* sim, ol_ball_state* out, uint32_t cap);
/* 0 takes the main ball out of play (it stays out through kickoffs); 1 brings it back at the next kickoff. */
OL_EXPORT(ol_enable_ball)     void        ol_enable_ball(ol_sim* sim, int enabled);
/* Wrap several creative edits: the arena is rebuilt once, at ol_end_edit. Don't step or read state between. */
OL_EXPORT(ol_begin_edit)      void        ol_begin_edit(ol_sim* sim);
OL_EXPORT(ol_end_edit)        int         ol_end_edit(ol_sim* sim);

/* Geometry for rendering. ol_get_hitbox: 0 ok. ol_get_pads: writes up to cap pads, returns count
 * (same order as ol_state.pad_active). */
OL_EXPORT(ol_get_hitbox)      int         ol_get_hitbox(uint32_t hitbox, ol_hitbox_info* out);
OL_EXPORT(ol_get_pads)        uint32_t    ol_get_pads(ol_sim* sim, ol_pad_info* out, uint32_t cap);

/* Arena collision for rendering/debug: triangle soup of OpenLeague's generated arena (mode SOCCAR). */
OL_EXPORT(ol_arena_mesh_tri_count) uint32_t     ol_arena_mesh_tri_count(void);
OL_EXPORT(ol_arena_mesh_verts)     const float* ol_arena_mesh_verts(void); /* tri_count * 9 floats */

/* WASM helpers so JS can allocate structs without a libc binding. */
OL_EXPORT(ol_alloc)           void*       ol_alloc(size_t bytes);
OL_EXPORT(ol_free)            void        ol_free(void* p);
OL_EXPORT(ol_sizeof_state)    size_t      ol_sizeof_state(void);
OL_EXPORT(ol_sizeof_config)   size_t      ol_sizeof_config(void);

#ifdef __cplusplus
}
#endif
#endif

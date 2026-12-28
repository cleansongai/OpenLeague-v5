// OpenLeague sim interface: RocketSim backend.
#include "../interface/ol_sim.h"
#include "arena_gen.h"

#include "RocketSim.h"
#include "Sim/btVehicleRL/btVehicleRL.h"

#include <cstdlib>
#include <cstring>
#include <deque>
#include <map>
#include <vector>
#include <algorithm>

using namespace RocketSim;

struct ol_sim {
    Arena* arena = nullptr;
    ol_config cfg{};
    std::deque<ol_event> events;
};

namespace {

bool g_initialized = false;
ol::TriMesh g_arena_mesh;
std::vector<float> g_arena_soup; // 9 floats per triangle, for rendering/debug

const CarConfig& HitboxConfig(uint32_t h) {
    switch (h) {
        case OL_HITBOX_DOMINUS:  return CAR_CONFIG_DOMINUS;
        case OL_HITBOX_PLANK:    return CAR_CONFIG_PLANK;
        case OL_HITBOX_BREAKOUT: return CAR_CONFIG_BREAKOUT;
        case OL_HITBOX_HYBRID:   return CAR_CONFIG_HYBRID;
        case OL_HITBOX_MERC:     return CAR_CONFIG_MERC;
        default:                 return CAR_CONFIG_OCTANE;
    }
}

GameMode ToGameMode(uint32_t mode) { return mode == OL_MODE_VOID ? GameMode::THE_VOID : GameMode::SOCCAR; }

void PushEvent(ol_sim* s, uint32_t type, uint32_t a, uint32_t b) {
    if (s->events.size() >= OL_MAX_EVENTS * 4) s->events.pop_front();
    s->events.push_back(ol_event{type, a, b, s->arena->tickCount});
}

// Solve contacts in a canonical order (by body IDs) instead of contact-creation order. Without this,
// a restored arena solves the same contacts in a different order and drifts by rounding.
void MakeDeterministic(Arena* a) {
    a->_bulletWorld.getDispatchInfo().m_deterministicOverlappingPairs = true;
    // Bullet only sets solverInfo.m_timeStep inside stepSimulation(), but RocketSim's wheel pushback
    // (resolveSingleCollision in the pre-tick) reads it before that. A new arena would use Bullet's
    // default of 1/60 s on its first tick, so set the real tick time up front.
    a->_bulletWorld.getSolverInfo().m_timeStep = a->tickTime;
}

void ApplyConfig(ol_sim* s) {
    MutatorConfig m = s->arena->GetMutatorConfig();
    const ol_config& c = s->cfg;
    m.gravity = Vec(0, 0, c.gravity_z);
    m.carMass = c.car_mass;
    m.ballMass = c.ball_mass;
    m.ballRadius = c.ball_radius;
    m.ballMaxSpeed = c.ball_max_speed;
    m.ballDrag = c.ball_drag;
    m.jumpAccel = c.jump_accel;
    m.jumpImmediateForce = c.jump_immediate_force;
    m.boostAccelGround = c.boost_accel_ground;
    m.boostAccelAir = c.boost_accel_air;
    m.boostUsedPerSecond = c.boost_used_per_second;
    m.carSpawnBoostAmount = c.car_spawn_boost;
    m.ballHitExtraForceScale = c.ball_hit_force_scale;
    m.bumpForceScale = c.bump_force_scale;
    m.unlimitedFlips = c.unlimited_flips;
    m.unlimitedDoubleJumps = c.unlimited_double_jumps;
    m.demoMode = c.demos_enabled ? DemoMode::NORMAL : DemoMode::DISABLED;
    s->arena->SetMutatorConfig(m);
}

void RegisterCallbacks(ol_sim* s) {
    if (s->arena->gameMode != GameMode::THE_VOID) {
        s->arena->SetGoalScoreCallback([](Arena*, Team team, void* u) {
            PushEvent((ol_sim*)u, OL_EVENT_GOAL, (uint32_t)team, 0);
        }, s);
    }
    s->arena->SetCarBumpCallback([](Arena*, Car* bumper, Car* victim, bool isDemo, void* u) {
        PushEvent((ol_sim*)u, isDemo ? OL_EVENT_DEMO : OL_EVENT_BUMP, bumper->id, victim->id);
    }, s);
}

void BodyOut(const PhysState& p, ol_body* b) {
    b->pos[0] = p.pos.x; b->pos[1] = p.pos.y; b->pos[2] = p.pos.z;
    b->vel[0] = p.vel.x; b->vel[1] = p.vel.y; b->vel[2] = p.vel.z;
    b->ang_vel[0] = p.angVel.x; b->ang_vel[1] = p.angVel.y; b->ang_vel[2] = p.angVel.z;
    const Vec* basis[3] = {&p.rotMat.forward, &p.rotMat.right, &p.rotMat.up};
    for (int i = 0; i < 3; i++) {
        b->rot[i * 3 + 0] = basis[i]->x; b->rot[i * 3 + 1] = basis[i]->y; b->rot[i * 3 + 2] = basis[i]->z;
    }
}

void BodyIn(const ol_body* b, PhysState& p) {
    p.pos = Vec(b->pos[0], b->pos[1], b->pos[2]);
    p.vel = Vec(b->vel[0], b->vel[1], b->vel[2]);
    p.angVel = Vec(b->ang_vel[0], b->ang_vel[1], b->ang_vel[2]);
    p.rotMat = RotMat(Vec(b->rot[0], b->rot[1], b->rot[2]),
                      Vec(b->rot[3], b->rot[4], b->rot[5]),
                      Vec(b->rot[6], b->rot[7], b->rot[8]));
}

std::vector<Car*> CarsById(Arena* a) {
    std::vector<Car*> cars(a->GetCars().begin(), a->GetCars().end());
    std::sort(cars.begin(), cars.end(), [](Car* x, Car* y) { return x->id < y->id; });
    return cars;
}

// ---- Exact snapshots ----
// RocketSim's own Serialize() round-trips positions through uu<->Bullet unit conversion and drops wheel
// state, so a restored arena drifts from the original within one tick. These snapshots store the raw
// Bullet rigid-body and wheel state instead, which makes restore bit-exact (needed for rollback netcode
// and replay scrubbing). Raw structs => only valid for the same build; use replays (inputs) for files.
constexpr uint32_t SNAP_MAGIC = 0x4E534C4F; // "OLSN"
constexpr uint32_t SNAP_VERSION = 3;

struct Writer {
    std::vector<uint8_t> d;
    template <typename T> void put(const T& v) { const uint8_t* p = (const uint8_t*)&v; d.insert(d.end(), p, p + sizeof(T)); }
};
struct Reader {
    const uint8_t* p; size_t n, i = 0; bool ok = true;
    template <typename T> T get() { T v{}; if (i + sizeof(T) > n) { ok = false; return v; } std::memcpy(&v, p + i, sizeof(T)); i += sizeof(T); return v; }
};

struct RawBody {
    btTransform xf, interpXf;
    btVector3 linVel, angVel, interpLinVel, interpAngVel;
    int activationState, islandTag, companionId;
    float deactivationTime;
};
RawBody SaveBody(const btRigidBody& rb) {
    return RawBody{rb.getWorldTransform(), rb.getInterpolationWorldTransform(), rb.getLinearVelocity(),
                   rb.getAngularVelocity(), rb.getInterpolationLinearVelocity(), rb.getInterpolationAngularVelocity(),
                   rb.getActivationState(), rb.getIslandTag(), rb.getCompanionId(), rb.getDeactivationTime()};
}
void LoadBody(btRigidBody& rb, const RawBody& b) {
    rb.getWorldTransform() = b.xf;
    rb.setInterpolationWorldTransform(b.interpXf);
    rb.m_linearVelocity = b.linVel;
    rb.m_angularVelocity = b.angVel;
    rb.setInterpolationLinearVelocity(b.interpLinVel);
    rb.setInterpolationAngularVelocity(b.interpAngVel);
    rb.updateInertiaTensor();
    rb.forceActivationState(b.activationState); // keep sleeping bodies asleep (sleep affects island solving)
    rb.setDeactivationTime(b.deactivationTime);
    rb.setIslandTag(b.islandTag);
    rb.setCompanionId(b.companionId);
}

// RocketSim's Bullet caches each shape's last AABB and reuses it when the transform's first two basis rows
// match. A cold cache in a restored arena can produce slightly different AABBs, so carry it over too.
struct ShapeCache { bool cached; btVector3 mn, mx; btTransform xf; };
ShapeCache SaveShape(const btCollisionShape& sh) { return ShapeCache{sh.m_aabbCached, sh.m_aabbMinCache, sh.m_aabbMaxCache, sh.m_aabbCacheTrans}; }
void LoadShape(btCollisionShape& sh, const ShapeCache& c) { sh.m_aabbCached = c.cached; sh.m_aabbMinCache = c.mn; sh.m_aabbMaxCache = c.mx; sh.m_aabbCacheTrans = c.xf; }

// btVehicleRL keeps per-wheel friction directions/impulses from the previous tick on the heap
template <typename T> void PutArray(Writer& w, const btAlignedObjectArray<T>& a) {
    w.put((uint32_t)a.size());
    for (int i = 0; i < a.size(); i++) w.put(a[i]);
}
template <typename T> void GetArray(Reader& r, btAlignedObjectArray<T>& a) {
    uint32_t n = r.get<uint32_t>();
    if (!r.ok || n > 16) { r.ok = false; return; }
    a.resize((int)n);
    for (uint32_t i = 0; i < n; i++) a[(int)i] = r.get<T>();
}

// Ground objects under wheels are pointers; store them as tags. 0 = none, 1 = static world, 2 = ball, 3+id = car
uint32_t GroundTag(Arena* a, const void* obj) {
    if (!obj) return 0;
    if (obj == &a->ball->_rigidBody) return 2;
    for (Car* c : a->GetCars()) if (obj == &c->_rigidBody) return 3 + c->id;
    return 1;
}
void* GroundPtr(Arena* a, uint32_t tag) {
    if (tag == 0) return nullptr;
    if (tag == 1) return a->_worldCollisionRBs.empty() ? nullptr : a->_worldCollisionRBs[0];
    if (tag == 2) return &a->ball->_rigidBody;
    Car* c = a->GetCar(tag - 3);
    return c ? &c->_rigidBody : nullptr;
}

} // namespace

extern "C" {

int ol_init(void) {
    if (g_initialized) return 0;
    g_arena_mesh = ol::GenerateSoccarArena();
    std::map<GameMode, std::vector<FileData>> meshes;
    meshes[GameMode::SOCCAR].push_back(ol::ToCollisionMeshFile(g_arena_mesh));
    RocketSim::InitFromMem(meshes, /*silent=*/true);

    const auto& v = g_arena_mesh.verts;
    for (int32_t idx : g_arena_mesh.tris) g_arena_soup.insert(g_arena_soup.end(), &v[idx * 3], &v[idx * 3] + 3);
    g_initialized = true;
    return 0;
}

const char* ol_backend_name(void) { return "rocketsim"; }
int ol_api_version(void) { return OL_API_VERSION; }

void ol_config_default(ol_config* out, uint32_t mode) {
    MutatorConfig m(ToGameMode(mode));
    std::memset(out, 0, sizeof(*out));
    out->mode = mode;
    out->gravity_z = m.gravity.z;
    out->car_mass = m.carMass;
    out->ball_mass = m.ballMass;
    out->ball_radius = m.ballRadius;
    out->ball_max_speed = m.ballMaxSpeed;
    out->ball_drag = m.ballDrag;
    out->jump_accel = m.jumpAccel;
    out->jump_immediate_force = m.jumpImmediateForce;
    out->boost_accel_ground = m.boostAccelGround;
    out->boost_accel_air = m.boostAccelAir;
    out->boost_used_per_second = m.boostUsedPerSecond;
    out->car_spawn_boost = m.carSpawnBoostAmount;
    out->ball_hit_force_scale = m.ballHitExtraForceScale;
    out->bump_force_scale = m.bumpForceScale;
    out->unlimited_flips = m.unlimitedFlips;
    out->unlimited_double_jumps = m.unlimitedDoubleJumps;
    out->demos_enabled = m.demoMode != DemoMode::DISABLED;
}

ol_sim* ol_create(const ol_config* cfg) {
    if (!g_initialized && ol_init() != 0) return nullptr;
    ol_sim* s = new ol_sim();
    if (cfg) s->cfg = *cfg; else ol_config_default(&s->cfg, OL_MODE_SOCCAR);
    s->arena = Arena::Create(ToGameMode(s->cfg.mode), ArenaConfig{}, OL_TICK_RATE);
    MakeDeterministic(s->arena);
    ApplyConfig(s);
    RegisterCallbacks(s);
    return s;
}

void ol_destroy(ol_sim* s) {
    if (!s) return;
    delete s->arena;
    delete s;
}

int32_t ol_add_car(ol_sim* s, uint32_t hitbox, uint32_t team) {
    if (s->arena->GetCars().size() >= OL_MAX_CARS) return -1;
    Car* c = s->arena->AddCar(team == OL_TEAM_ORANGE ? Team::ORANGE : Team::BLUE, HitboxConfig(hitbox));
    return (int32_t)c->id;
}

int ol_remove_car(ol_sim* s, uint32_t id) { return s->arena->RemoveCar(id) ? 0 : -1; }

int ol_set_input(ol_sim* s, uint32_t id, const ol_input* in) {
    Car* c = s->arena->GetCar(id);
    if (!c) return -1;
    CarControls cc;
    cc.throttle = in->throttle; cc.steer = in->steer;
    cc.pitch = in->pitch; cc.yaw = in->yaw; cc.roll = in->roll;
    cc.jump = in->jump != 0; cc.boost = in->boost != 0; cc.handbrake = in->handbrake != 0;
    c->controls = cc;
    return 0;
}

void ol_step(ol_sim* s, uint32_t ticks) { s->arena->Step((int)ticks); }

void ol_reset_kickoff(ol_sim* s, int32_t seed) { s->arena->ResetToRandomKickoff(seed < 0 ? 0 : seed); }

void ol_get_state(ol_sim* s, ol_state* out) {
    // RocketSim's GetState() writes pos/vel back into the object's internal state, so reading would
    // change what later ticks see. Save and restore it so that observing the sim never alters it.
    std::memset(out, 0, sizeof(*out));
    out->tick = s->arena->tickCount;
    {
        BallState saved = s->arena->ball->_internalState;
        BodyOut(s->arena->ball->GetState(), &out->ball);
        s->arena->ball->_internalState = saved;
    }
    auto cars = CarsById(s->arena);
    out->n_cars = (uint32_t)std::min<size_t>(cars.size(), OL_MAX_CARS);
    for (uint32_t i = 0; i < out->n_cars; i++) {
        Car* c = cars[i];
        CarState saved = c->_internalState;
        CarState cs = c->GetState();
        c->_internalState = saved;
        ol_car_state& o = out->cars[i];
        o.id = c->id; o.team = (uint8_t)c->team;
        o.on_ground = cs.isOnGround; o.has_jumped = cs.hasJumped; o.has_double_jumped = cs.hasDoubleJumped;
        o.has_flipped = cs.hasFlipped; o.is_demoed = cs.isDemoed; o.is_supersonic = cs.isSupersonic;
        o.boost = cs.boost;
        BodyOut(cs, &o.body);
    }
    const auto& pads = s->arena->GetBoostPads();
    out->n_pads = (uint32_t)std::min<size_t>(pads.size(), OL_MAX_PADS);
    for (uint32_t i = 0; i < out->n_pads; i++) {
        auto ps = pads[i]->GetState();
        out->pad_active[i] = ps.isActive;
        out->pad_cooldown[i] = ps.cooldown;
    }
}

void ol_set_ball(ol_sim* s, const ol_body* b) {
    BallState bs = s->arena->ball->GetState();
    BodyIn(b, bs);
    s->arena->ball->SetState(bs);
}

int ol_set_car(ol_sim* s, uint32_t id, const ol_car_state* in) {
    Car* c = s->arena->GetCar(id);
    if (!c) return -1;
    CarState cs = c->GetState();
    BodyIn(&in->body, cs);
    cs.boost = in->boost;
    cs.isOnGround = in->on_ground;
    cs.hasJumped = in->has_jumped;
    cs.hasDoubleJumped = in->has_double_jumped;
    cs.hasFlipped = in->has_flipped;
    c->SetState(cs);
    return 0;
}

size_t ol_snapshot(ol_sim* s, uint8_t* buf, size_t cap) {
    Arena* a = s->arena;
    Writer w;
    w.put(SNAP_MAGIC); w.put(SNAP_VERSION);
    w.put((uint32_t)sizeof(CarState)); w.put((uint32_t)sizeof(btWheelInfoRL)); w.put((uint32_t)sizeof(BallState));
    w.put(s->cfg);
    w.put(a->tickCount); w.put(a->_lastCarID);
    auto cars = CarsById(a);
    w.put((uint32_t)cars.size());
    for (Car* c : cars) {
        w.put(c->id); w.put(c->team); w.put(c->config); w.put(c->controls);
        w.put(c->_internalState); w.put(c->_velocityImpulseCache); w.put(SaveBody(c->_rigidBody));
        w.put(SaveShape(c->_compoundShape)); w.put(SaveShape(c->_childHitboxShape));
        PutArray(w, c->_bulletVehicle.m_forwardWS); PutArray(w, c->_bulletVehicle.m_axle);
        PutArray(w, c->_bulletVehicle.m_forwardImpulse); PutArray(w, c->_bulletVehicle.m_sideImpulse);
        w.put((uint32_t)c->_bulletVehicle.m_wheelInfo.size());
        for (int i = 0; i < c->_bulletVehicle.m_wheelInfo.size(); i++) {
            btWheelInfoRL wheel = c->_bulletVehicle.m_wheelInfo[i];
            uint32_t tag = GroundTag(a, wheel.m_raycastInfo.m_groundObject);
            wheel.m_raycastInfo.m_groundObject = nullptr; wheel.m_clientInfo = nullptr;
            w.put(wheel); w.put(tag);
        }
    }
    w.put(a->ball->_internalState); w.put(a->ball->_velocityImpulseCache); w.put(SaveBody(a->ball->_rigidBody));
    w.put((uint32_t)a->_boostPads.size());
    for (BoostPad* pad : a->_boostPads) {
        BoostPadState ps = pad->GetState();
        ps.curLockedCar = nullptr; // reset by RocketSim at the start of every tick
        w.put(ps);
    }
    if (buf && cap >= w.d.size()) std::memcpy(buf, w.d.data(), w.d.size());
    return w.d.size();
}

int ol_restore(ol_sim* s, const uint8_t* buf, size_t len) {
    Reader r{buf, len};
    if (r.get<uint32_t>() != SNAP_MAGIC || r.get<uint32_t>() != SNAP_VERSION) return -1;
    if (r.get<uint32_t>() != sizeof(CarState) || r.get<uint32_t>() != sizeof(btWheelInfoRL) ||
        r.get<uint32_t>() != sizeof(BallState)) return -2; // snapshot from a different build
    ol_config cfg = r.get<ol_config>();
    uint64_t tick = r.get<uint64_t>();
    uint32_t lastCarID = r.get<uint32_t>();
    uint32_t nCars = r.get<uint32_t>();
    if (!r.ok || nCars > OL_MAX_CARS) return -3;

    // Rebuild a fresh arena with the same cars (same IDs, added in ID order)
    ol_sim tmp; tmp.cfg = cfg;
    tmp.arena = Arena::Create(ToGameMode(cfg.mode), ArenaConfig{}, OL_TICK_RATE);
    MakeDeterministic(tmp.arena);
    ApplyConfig(&tmp);
    Arena* a = tmp.arena;

    struct PendingWheel { Car* car; int idx; uint32_t tag; };
    std::vector<PendingWheel> wheels;
    for (uint32_t k = 0; k < nCars; k++) {
        uint32_t id = r.get<uint32_t>();
        Team team = r.get<Team>();
        CarConfig carCfg = r.get<CarConfig>();
        CarControls controls = r.get<CarControls>();
        CarState st = r.get<CarState>();
        Vec impulse = r.get<Vec>();
        RawBody body = r.get<RawBody>();
        ShapeCache compoundCache = r.get<ShapeCache>(), boxCache = r.get<ShapeCache>();
        btAlignedObjectArray<btVector3> fwdWS, axle;
        btAlignedObjectArray<float> fwdImp, sideImp;
        GetArray(r, fwdWS); GetArray(r, axle); GetArray(r, fwdImp); GetArray(r, sideImp);
        uint32_t nWheels = r.get<uint32_t>();
        if (!r.ok) { delete a; return -3; }

        Car* c = a->AddCar(team, carCfg);
        a->_carIDMap.erase(c->id);
        c->id = id;
        a->_carIDMap[id] = c;
        c->controls = controls;
        c->_internalState = st;
        c->_velocityImpulseCache = impulse;
        LoadBody(c->_rigidBody, body);
        LoadShape(c->_compoundShape, compoundCache);
        LoadShape(c->_childHitboxShape, boxCache);
        c->_bulletVehicle.m_forwardWS = fwdWS; c->_bulletVehicle.m_axle = axle;
        c->_bulletVehicle.m_forwardImpulse = fwdImp; c->_bulletVehicle.m_sideImpulse = sideImp;
        for (uint32_t i = 0; i < nWheels; i++) {
            btWheelInfoRL wheel = r.get<btWheelInfoRL>();
            uint32_t tag = r.get<uint32_t>();
            if ((int)i < c->_bulletVehicle.m_wheelInfo.size()) {
                void* clientInfo = c->_bulletVehicle.m_wheelInfo[i].m_clientInfo;
                c->_bulletVehicle.m_wheelInfo[i] = wheel;
                c->_bulletVehicle.m_wheelInfo[i].m_clientInfo = clientInfo;
                wheels.push_back({c, (int)i, tag});
            }
        }
    }
    a->_lastCarID = lastCarID;
    for (auto& pw : wheels) // resolve after all cars exist (a wheel can rest on another car)
        pw.car->_bulletVehicle.m_wheelInfo[pw.idx].m_raycastInfo.m_groundObject = GroundPtr(a, pw.tag);

    a->ball->_internalState = r.get<BallState>();
    a->ball->_velocityImpulseCache = r.get<Vec>();
    LoadBody(a->ball->_rigidBody, r.get<RawBody>());
    uint32_t nPads = r.get<uint32_t>();
    if (!r.ok || nPads != a->_boostPads.size()) { delete a; return -3; }
    for (BoostPad* pad : a->_boostPads) pad->SetState(r.get<BoostPadState>());
    if (!r.ok) { delete a; return -3; }
    a->tickCount = tick;

    delete s->arena;
    s->arena = a;
    s->cfg = cfg;
    s->events.clear();
    RegisterCallbacks(s);
    return 0;
}

uint64_t ol_state_hash(ol_sim* s) {
    // Hash of the observable state in a fixed, platform-independent layout (RocketSim's own serializer
    // writes some platform-sized fields, so its bytes differ between 32-bit WASM and 64-bit native).
    static ol_state st;
    ol_get_state(s, &st);
    uint64_t h = 1469598103934665603ULL;
    auto mix = [&h](const void* p, size_t n) {
        const uint8_t* b = (const uint8_t*)p;
        for (size_t i = 0; i < n; i++) { h ^= b[i]; h *= 1099511628211ULL; }
    };
    mix(&st.tick, sizeof st.tick);
    mix(&st.ball, sizeof st.ball);
    mix(&st.n_cars, sizeof st.n_cars);
    for (uint32_t i = 0; i < st.n_cars; i++) mix(&st.cars[i], sizeof st.cars[i]);
    mix(&st.n_pads, sizeof st.n_pads);
    mix(st.pad_active, st.n_pads);
    mix(st.pad_cooldown, st.n_pads * sizeof(float));
    return h;
}

uint32_t ol_poll_events(ol_sim* s, ol_event* out, uint32_t cap) {
    uint32_t n = 0;
    while (n < cap && !s->events.empty()) { out[n++] = s->events.front(); s->events.pop_front(); }
    return n;
}

int ol_get_hitbox(uint32_t hitbox, ol_hitbox_info* out) {
    if (hitbox > OL_HITBOX_MERC) return -1;
    const CarConfig& c = HitboxConfig(hitbox);
    auto v3 = [](float* dst, const Vec& v) { dst[0] = v.x; dst[1] = v.y; dst[2] = v.z; };
    v3(out->hitbox_size, c.hitboxSize);
    v3(out->hitbox_offset, c.hitboxPosOffset);
    out->front_wheel_radius = c.frontWheels.wheelRadius;
    out->front_suspension_rest = c.frontWheels.suspensionRestLength;
    v3(out->front_wheel_offset, c.frontWheels.connectionPointOffset);
    out->back_wheel_radius = c.backWheels.wheelRadius;
    out->back_suspension_rest = c.backWheels.suspensionRestLength;
    v3(out->back_wheel_offset, c.backWheels.connectionPointOffset);
    return 0;
}

uint32_t ol_get_pads(ol_sim* s, ol_pad_info* out, uint32_t cap) {
    const auto& pads = s->arena->GetBoostPads();
    uint32_t n = (uint32_t)std::min<size_t>(pads.size(), cap);
    for (uint32_t i = 0; i < n; i++) {
        const auto& c = pads[i]->config;
        out[i].pos[0] = c.pos.x; out[i].pos[1] = c.pos.y; out[i].pos[2] = c.pos.z;
        out[i].is_big = c.isBig;
    }
    return (uint32_t)pads.size();
}

uint32_t ol_arena_mesh_tri_count(void) { return (uint32_t)(g_arena_soup.size() / 9); }
const float* ol_arena_mesh_verts(void) { return g_arena_soup.data(); }

void* ol_alloc(size_t bytes) { return std::calloc(1, bytes); }
void ol_free(void* p) { std::free(p); }
size_t ol_sizeof_state(void) { return sizeof(ol_state); }
size_t ol_sizeof_config(void) { return sizeof(ol_config); }

} // extern "C"

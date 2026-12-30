// OpenLeague sim interface: RocketSim backend.
#include "../interface/ol_sim.h"
#include "arena_gen.h"

#include "RocketSim.h"
#include "Sim/btVehicleRL/btVehicleRL.h"
#include "../libsrc/bullet3-3.24/BulletCollision/CollisionDispatch/btInternalEdgeUtility.h"
#include "../libsrc/bullet3-3.24/BulletCollision/CollisionShapes/btTriangleMesh.h"

#include <cstdlib>
#include <cstring>
#include <deque>
#include <map>
#include <vector>
#include <algorithm>
#include <cmath>

using namespace RocketSim;

// Collision shapes for arena pieces. Arena's destructor never frees BVH shapes, so we own them.
struct OwnedShape {
    btTriangleMesh* mesh; btBvhTriangleMeshShape* shape; btTriangleInfoMap* info;
};

// A moving arena piece: triangles around its origin plus a motion that depends only on the tick.
struct Mover { std::vector<float> tris; ol_motion motion{}; };

// An extra ball. `ball` lives in the arena's world; before the first build only `start` is known.
struct ExtraBall { ol_ball_config cfg{}; ol_ball_state start{}; bool active = false; Ball* ball = nullptr; MutatorConfig* conf = nullptr; };

struct ol_sim {
    Arena* arena = nullptr;
    ol_config cfg{};
    std::deque<ol_event> events;
    std::vector<std::vector<float>> pieces;   // extra static meshes (triangle soup, uu)
    std::vector<Mover> movers;                // moving pieces
    std::vector<btRigidBody*> moverBodies;    // their bodies in the current arena (owned by the arena)
    std::vector<ExtraBall> balls;             // extra balls, in index order
    bool mainBall = true;                     // false = the main ball is out of play
    bool batching = false, dirty = false;     // ol_begin_edit / ol_end_edit
    std::vector<OwnedShape> owned;            // shapes of the current arena's pieces
    float maxAABB = 0;                        // broadphase cell size floor for big custom cars (uu)
};

// RocketSim's broadphase grid cells must fit the largest dynamic object. Keep the stock size (370 uu)
// unless a big ball or a big custom car needs more, so default arenas behave exactly as before.
static float CellSize(const ol_config& cfg, float carNeed) {
    float ballNeed = cfg.ball_radius * 2.f * 1.8f;   // AABB diagonal of the ball plus margin
    return std::max({370.f, ballNeed, carNeed});
}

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
    m.ballWorldRestitution = c.ball_restitution;
    m.ballWorldFriction = c.ball_friction;
    m.bumpForceScale = c.bump_force_scale;
    m.unlimitedFlips = c.unlimited_flips;
    m.unlimitedDoubleJumps = c.unlimited_double_jumps;
    m.demoMode = c.demos_enabled ? DemoMode::NORMAL : DemoMode::DISABLED;
    s->arena->SetMutatorConfig(m); // also resets every body's gravity to the arena's
    if (c.ball_gravity_scale != 1.f) s->arena->ball->_rigidBody.setGravity(s->arena->_bulletWorld.getGravity() * c.ball_gravity_scale);
}

void FreeShapes(std::vector<OwnedShape>& v) {
    for (auto& o : v) { delete o.shape; delete o.info; delete o.mesh; }
    v.clear();
}

// Adds one piece (triangle soup in uu) as static collision. Must run before cars are added so the
// world's object order (and Bullet's unique IDs) is the same every time the arena is rebuilt.
OwnedShape AddPiece(Arena* a, const std::vector<float>& tris) {
    auto* mesh = new btTriangleMesh();
    for (size_t i = 0; i + 8 < tris.size(); i += 9)
        mesh->addTriangle(btVector3(tris[i], tris[i + 1], tris[i + 2]) * UU_TO_BT,
                          btVector3(tris[i + 3], tris[i + 4], tris[i + 5]) * UU_TO_BT,
                          btVector3(tris[i + 6], tris[i + 7], tris[i + 8]) * UU_TO_BT);
    auto* shape = new btBvhTriangleMeshShape(mesh, true);
    auto* info = new btTriangleInfoMap();
    btGenerateInternalEdgeInfo(shape, info);
    shape->setTriangleInfoMap(info);
    a->_worldCollisionBvhShapes.push_back(shape);
    btRigidBody* rb = a->_AddStaticCollisionShape(shape, btVector3(0, 0, 0));
    if (a->gameMode == GameMode::THE_VOID) { // no stadium here, so the pieces are the arena surface
        rb->setRestitution(RLConst::ARENA_COLLISION_BASE_RESTITUTION);
        rb->setFriction(RLConst::ARENA_COLLISION_BASE_FRICTION);
        rb->setRollingFriction(0.f);
    }
    return OwnedShape{mesh, shape, info};
}

// ---- Moving pieces ----
constexpr float TWO_PI = 6.28318530717958647692f;

float SpinAngle(const ol_motion& m, uint64_t tick) {
    if (!m.spin_period) return 0;
    uint32_t p = (uint32_t)std::abs(m.spin_period);
    float a = TWO_PI * ((float)(tick % p) / (float)p);
    return m.spin_period < 0 ? -a : a;
}
btTransform MoverPose(const ol_motion& m, uint64_t tick) {
    float s = 0;
    if (m.travel_period) s = 0.5f - 0.5f * cosf(TWO_PI * ((float)((tick + m.travel_phase) % m.travel_period) / (float)m.travel_period));
    btVector3 pos = btVector3(m.origin[0] + m.travel[0] * s, m.origin[1] + m.travel[1] * s, m.origin[2] + m.travel[2] * s) * UU_TO_BT;
    // Rodrigues' rotation about the (unit) world axis
    float ang = SpinAngle(m, tick), c = cosf(ang), n = sinf(ang), k = 1 - c;
    float x = m.axis[0], y = m.axis[1], z = m.axis[2];
    return btTransform(btMatrix3x3(c + x * x * k, x * y * k - z * n, x * z * k + y * n,
                                   y * x * k + z * n, c + y * y * k, y * z * k - x * n,
                                   z * x * k - y * n, z * y * k + x * n, c + z * z * k), pos);
}

btRigidBody* AddMover(Arena* a, const Mover& m, std::vector<OwnedShape>& owned) {
    owned.push_back(AddPiece(a, m.tris));
    btRigidBody* rb = a->_worldCollisionRBs.back();
    rb->setRestitution(RLConst::ARENA_COLLISION_BASE_RESTITUTION);
    rb->setFriction(RLConst::ARENA_COLLISION_BASE_FRICTION);
    rb->setCollisionFlags(rb->getCollisionFlags() | btCollisionObject::CF_KINEMATIC_OBJECT);
    // Register the whole swept volume with the broadphase once; the narrowphase uses the exact pose
    float r2 = 0;
    btVector3 mn(1e9f, 1e9f, 1e9f), mx(-1e9f, -1e9f, -1e9f);
    for (size_t i = 0; i + 2 < m.tris.size(); i += 3) {
        btVector3 v(m.tris[i], m.tris[i + 1], m.tris[i + 2]);
        r2 = std::max(r2, v.length2()); mn.setMin(v); mx.setMax(v);
    }
    if (m.motion.spin_period) { float r = sqrtf(r2); mn.setValue(-r, -r, -r); mx.setValue(r, r, r); }
    btVector3 o(m.motion.origin[0], m.motion.origin[1], m.motion.origin[2]), t(m.motion.travel[0], m.motion.travel[1], m.motion.travel[2]);
    btVector3 lo = o, hi = o + t; lo.setMin(o + t); hi.setMax(o);
    btVector3 pad(20, 20, 20);
    a->_bulletWorldParams.broadphase->setAabb(rb->getBroadphaseProxy(), (lo + mn - pad) * UU_TO_BT, (hi + mx + pad) * UU_TO_BT, nullptr);
    return rb;
}

// Pose and velocity for the coming tick. A pure function of the tick, so snapshots don't store any of it.
void PoseMovers(ol_sim* s) {
    uint64_t t = s->arena->tickCount;
    for (size_t i = 0; i < s->movers.size(); i++) {
        const ol_motion& m = s->movers[i].motion;
        btRigidBody* rb = s->moverBodies[i];
        btTransform now = MoverPose(m, t), next = MoverPose(m, t + 1);
        rb->setWorldTransform(now);
        rb->setInterpolationWorldTransform(now);
        rb->m_linearVelocity = (next.getOrigin() - now.getOrigin()) * (float)OL_TICK_RATE;
        float w = m.spin_period ? TWO_PI * (float)OL_TICK_RATE / (float)m.spin_period : 0.f;
        rb->m_angularVelocity = btVector3(m.axis[0], m.axis[1], m.axis[2]) * w;

        // RocketSim puts a perfectly still ball to sleep, and nothing collides with a sleeping ball.
        // Nudge it (by 0.05 uu/s) while it lies in a moving piece's path.
        for (size_t k = 0; k <= s->balls.size(); k++) {
        if (k ? !s->balls[k - 1].active : !s->mainBall) continue;
        btRigidBody& ball = (k ? s->balls[k - 1].ball : s->arena->ball)->_rigidBody;
        if (ball.m_linearVelocity.length2() == 0 && ball.m_angularVelocity.length2() == 0) {
            btVector3 lo, hi; s->arena->_bulletWorldParams.broadphase->getAabb(rb->getBroadphaseProxy(), lo, hi);
            const btVector3& p = ball.getWorldTransform().getOrigin();
            float r = (k ? s->balls[k - 1].cfg.radius : s->cfg.ball_radius) * UU_TO_BT;
            if (p.x() > lo.x() - r && p.y() > lo.y() - r && p.z() > lo.z() - r && p.x() < hi.x() + r && p.y() < hi.y() + r && p.z() < hi.z() + r)
                ball.m_linearVelocity = btVector3(0, 0, -0.001f);
        }
        }
    }
}

// ---- Balls in and out of play ----
// A ball that's out of play sits still in the bottom corner of the broadphase grid with contacts off. Keeping it in
// the world (instead of removing it) keeps the object order fixed, which rollback needs.
void Park(Arena* a, Ball* b) {
    BallState st;
    const ArenaConfig& ac = a->GetArenaConfig();
    st.pos = Vec(ac.minPos.x + 100, ac.minPos.y + 100, ac.minPos.z - 2000);
    st.vel = Vec(); st.angVel = Vec();
    b->SetState(st);
    b->_rigidBody.setCollisionFlags(b->_rigidBody.getCollisionFlags() | btCollisionObject::CF_NO_CONTACT_RESPONSE);
    b->_rigidBody.forceActivationState(ISLAND_SLEEPING);
}
void Unpark(Ball* b) { b->_rigidBody.setCollisionFlags(b->_rigidBody.getCollisionFlags() & ~btCollisionObject::CF_NO_CONTACT_RESPONSE); }

void BuildBalls(Arena* a, std::vector<ExtraBall>& balls) {
    for (auto& e : balls) {
        e.conf = new MutatorConfig(a->GetMutatorConfig());
        e.conf->ballRadius = e.cfg.radius; e.conf->ballMass = e.cfg.mass; e.conf->ballMaxSpeed = e.cfg.max_speed;
        e.conf->ballDrag = e.cfg.drag; e.conf->ballWorldRestitution = e.cfg.restitution; e.conf->ballWorldFriction = e.cfg.friction;
        e.conf->ballHitExtraForceScale = e.cfg.hit_force_scale;
        e.ball = Ball::_AllocBall();
        e.ball->_BulletSetup(a->gameMode, &a->_bulletWorld, *e.conf, false);
        e.ball->_ownConfig = e.conf;
        e.ball->_rigidBody.setGravity(a->_bulletWorld.getGravity() * e.cfg.gravity_scale);
        Park(a, e.ball);
    }
}
void FreeBalls(Arena* a, std::vector<ExtraBall>& balls) { // before deleting the arena
    for (auto& e : balls) if (e.ball) { a->_bulletWorld.removeCollisionObject(&e.ball->_rigidBody); Ball::_DestroyBall(e.ball); delete e.conf; e.ball = nullptr; e.conf = nullptr; }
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
constexpr uint32_t SNAP_VERSION = 8;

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

// Ground objects under wheels are pointers; store them as tags.
// 0 = none, 1 = static world, 2 = ball, 3+id = car, MOVER_TAG+i = moving piece
constexpr uint32_t MOVER_TAG = 0x80000000u, BALL_TAG = 0x40000000u; // BALL_TAG+i = extra ball
uint32_t GroundTag(Arena* a, const std::vector<btRigidBody*>& movers, const std::vector<ExtraBall>& balls, const void* obj) {
    if (!obj) return 0;
    for (size_t i = 0; i < balls.size(); i++) if (obj == &balls[i].ball->_rigidBody) return BALL_TAG + (uint32_t)i;
    for (size_t i = 0; i < movers.size(); i++) if (obj == movers[i]) return MOVER_TAG + (uint32_t)i;
    if (obj == &a->ball->_rigidBody) return 2;
    for (Car* c : a->GetCars()) if (obj == &c->_rigidBody) return 3 + c->id;
    return 1;
}
void* GroundPtr(Arena* a, const std::vector<btRigidBody*>& movers, const std::vector<ExtraBall>& balls, uint32_t tag) {
    if (tag >= MOVER_TAG) return tag - MOVER_TAG < movers.size() ? movers[tag - MOVER_TAG] : nullptr;
    if (tag >= BALL_TAG) return tag - BALL_TAG < balls.size() ? &balls[tag - BALL_TAG].ball->_rigidBody : nullptr;
    if (tag == 0) return nullptr;
    if (tag == 1) return a->_worldCollisionRBs.empty() ? nullptr : a->_worldCollisionRBs[0];
    if (tag == 2) return &a->ball->_rigidBody;
    Car* c = a->GetCar(tag - 3);
    return c ? &c->_rigidBody : nullptr;
}

} // namespace

namespace {
// The one way an arena is built: mode, determinism settings, physics config, then arena pieces.
// Cars are added afterwards by the caller. Rebuilding always gives the same world object order.
Arena* BuildArena(const ol_config& cfg, const std::vector<std::vector<float>>& pieces, const std::vector<Mover>& movers,
                  std::vector<btRigidBody*>& moverBodies, std::vector<ExtraBall>& balls, std::vector<OwnedShape>& owned, float carNeed) {
    ArenaConfig ac{};
    for (const auto& b : balls) carNeed = std::max(carNeed, b.cfg.radius * 3.6f);
    ac.maxAABBLen = CellSize(cfg, carNeed);
    if (cfg.mode == OL_MODE_VOID) {
        // Open world: size the broadphase grid to the map, with coarser cells on bigger maps
        Vec lo(-5600, -6000, -3000), hi(5600, 6000, 4000);
        auto grow = [&](float x, float y, float z) {
            lo = Vec(std::min(lo.x, x - 3000), std::min(lo.y, y - 3000), std::min(lo.z, z - 3000));
            hi = Vec(std::max(hi.x, x + 3000), std::max(hi.y, y + 3000), std::max(hi.z, z + 3000));
        };
        for (const auto& p : pieces) for (size_t i = 0; i + 2 < p.size(); i += 3) grow(p[i], p[i + 1], p[i + 2]);
        for (const auto& m : movers) { const float* o = m.motion.origin; const float* t = m.motion.travel; grow(o[0], o[1], o[2]); grow(o[0] + t[0], o[1] + t[1], o[2] + t[2]); }
        ac.minPos = lo; ac.maxPos = hi;
        while (std::ceil((hi.x - lo.x) / ac.maxAABBLen) * std::ceil((hi.y - lo.y) / ac.maxAABBLen) * std::ceil((hi.z - lo.z) / ac.maxAABBLen) > 60000.f)
            ac.maxAABBLen *= 1.25f;
    }
    Arena* a = Arena::Create(ToGameMode(cfg.mode), ac, OL_TICK_RATE);
    MakeDeterministic(a);
    ol_sim tmp; tmp.arena = a; tmp.cfg = cfg;
    ApplyConfig(&tmp);
    tmp.arena = nullptr;
    for (const auto& p : pieces) owned.push_back(AddPiece(a, p));
    moverBodies.clear();
    for (const auto& m : movers) moverBodies.push_back(AddMover(a, m, owned));
    BuildBalls(a, balls);
    return a;
}

// Rebuild the arena in canonical order from an exact snapshot of the current state (used after
// changing config or pieces, so live edits stay deterministic and rollback-safe).
int Rebuild(ol_sim* s) {
    if (s->batching) { s->dirty = true; return 0; }
    size_t n = ol_snapshot(s, nullptr, 0);
    std::vector<uint8_t> buf(n);
    ol_snapshot(s, buf.data(), n);
    return ol_restore(s, buf.data(), n);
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
    out->ball_restitution = m.ballWorldRestitution;
    out->ball_friction = m.ballWorldFriction;
    out->ball_gravity_scale = 1.f;
    out->unlimited_flips = m.unlimitedFlips;
    out->unlimited_double_jumps = m.unlimitedDoubleJumps;
    out->demos_enabled = m.demoMode != DemoMode::DISABLED;
}

ol_sim* ol_create(const ol_config* cfg) {
    if (!g_initialized && ol_init() != 0) return nullptr;
    ol_sim* s = new ol_sim();
    if (cfg) s->cfg = *cfg; else ol_config_default(&s->cfg, OL_MODE_SOCCAR);
    s->arena = BuildArena(s->cfg, s->pieces, s->movers, s->moverBodies, s->balls, s->owned, 0);
    RegisterCallbacks(s);
    return s;
}

void ol_destroy(ol_sim* s) {
    if (!s) return;
    FreeBalls(s->arena, s->balls);
    delete s->arena;
    FreeShapes(s->owned);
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

void ol_step(ol_sim* s, uint32_t ticks) {
    if (s->movers.empty() && s->balls.empty()) { s->arena->Step((int)ticks); return; }
    for (uint32_t i = 0; i < ticks; i++) {
        PoseMovers(s);
        for (auto& e : s->balls) { // same sleep rule as RocketSim's own ball
            btRigidBody& rb = e.ball->_rigidBody;
            bool still = !e.active || (rb.m_linearVelocity.length2() == 0 && rb.m_angularVelocity.length2() == 0);
            rb.setActivationState(still ? ISLAND_SLEEPING : ACTIVE_TAG);
        }
        s->arena->Step(1);
        for (auto& e : s->balls) if (e.active) e.ball->_FinishPhysicsTick(*e.conf);
    }
}

void ol_reset_kickoff(ol_sim* s, int32_t seed) {
    if (s->mainBall) Unpark(s->arena->ball);
    s->arena->ResetToRandomKickoff(seed < 0 ? 0 : seed);
    if (!s->mainBall) Park(s->arena, s->arena->ball);
}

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
    if (!s->mainBall) return;
    Unpark(s->arena->ball);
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
    w.put(s->maxAABB);
    w.put((uint32_t)s->pieces.size());
    for (const auto& p : s->pieces) { w.put((uint32_t)p.size()); for (float f : p) w.put(f); }
    w.put((uint32_t)s->movers.size());
    for (const auto& m : s->movers) { w.put(m.motion); w.put((uint32_t)m.tris.size()); for (float v : m.tris) w.put(v); }
    w.put(a->tickCount); w.put(a->_lastCarID);
    auto cars = CarsById(a);
    w.put((uint32_t)cars.size());
    w.put((uint32_t)s->balls.size());
    for (const auto& e : s->balls) {
        w.put(e.cfg); w.put(e.start); w.put(e.active); w.put(e.ball != nullptr);
        if (e.ball) { w.put(e.ball->_internalState); w.put(e.ball->_velocityImpulseCache); w.put(SaveBody(e.ball->_rigidBody)); }
    }
    w.put(s->mainBall);
    for (Car* c : cars) {
        w.put(c->id); w.put(c->team); w.put(c->config); w.put(c->controls);
        w.put(c->_internalState); w.put(c->_velocityImpulseCache); w.put(SaveBody(c->_rigidBody));
        w.put(SaveShape(c->_compoundShape)); w.put(SaveShape(c->_childHitboxShape));
        PutArray(w, c->_bulletVehicle.m_forwardWS); PutArray(w, c->_bulletVehicle.m_axle);
        PutArray(w, c->_bulletVehicle.m_forwardImpulse); PutArray(w, c->_bulletVehicle.m_sideImpulse);
        w.put((uint32_t)c->_bulletVehicle.m_wheelInfo.size());
        for (int i = 0; i < c->_bulletVehicle.m_wheelInfo.size(); i++) {
            btWheelInfoRL wheel = c->_bulletVehicle.m_wheelInfo[i];
            uint32_t tag = GroundTag(a, s->moverBodies, s->balls, wheel.m_raycastInfo.m_groundObject);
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
    float maxAABB = r.get<float>();
    uint32_t nPieces = r.get<uint32_t>();
    if (!r.ok || nPieces > 4096) return -3;
    std::vector<std::vector<float>> pieces(nPieces);
    for (auto& p : pieces) {
        uint32_t nf = r.get<uint32_t>();
        if (!r.ok || nf > (1u << 22)) return -3;
        p.resize(nf);
        for (auto& f : p) f = r.get<float>();
    }
    uint32_t nMovers = r.get<uint32_t>();
    if (!r.ok || nMovers > OL_MAX_MOVERS) return -3;
    std::vector<Mover> movers(nMovers);
    for (auto& m : movers) {
        m.motion = r.get<ol_motion>();
        uint32_t nf = r.get<uint32_t>();
        if (!r.ok || nf > (1u << 22)) return -3;
        m.tris.resize(nf);
        for (auto& v : m.tris) v = r.get<float>();
    }
    uint64_t tick = r.get<uint64_t>();
    uint32_t lastCarID = r.get<uint32_t>();
    uint32_t nCars = r.get<uint32_t>();
    if (!r.ok || nCars > OL_MAX_CARS) return -3;

    // Ball definitions come first (they're needed to build the world); their state is applied after
    uint32_t nBalls = r.get<uint32_t>();
    if (!r.ok || nBalls > OL_MAX_BALLS) return -3;
    std::vector<ExtraBall> balls(nBalls);
    struct BallSnap { bool built; BallState st; Vec impulse; RawBody body; };
    std::vector<BallSnap> ballSnaps(nBalls);
    for (uint32_t i = 0; i < nBalls; i++) {
        balls[i].cfg = r.get<ol_ball_config>(); balls[i].start = r.get<ol_ball_state>(); balls[i].active = r.get<bool>();
        BallSnap& b = ballSnaps[i]; b.built = r.get<bool>();
        if (b.built) { b.st = r.get<BallState>(); b.impulse = r.get<Vec>(); b.body = r.get<RawBody>(); }
    }
    bool mainBall = r.get<bool>();

    // Rebuild a fresh arena with the same config, pieces and cars (same IDs, added in ID order)
    std::vector<OwnedShape> owned;
    std::vector<btRigidBody*> moverBodies;
    Arena* a = BuildArena(cfg, pieces, movers, moverBodies, balls, owned, maxAABB);
    auto fail = [&](int code) { FreeBalls(a, balls); delete a; FreeShapes(owned); return code; };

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
        if (!r.ok) return fail(-3);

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
        pw.car->_bulletVehicle.m_wheelInfo[pw.idx].m_raycastInfo.m_groundObject = GroundPtr(a, moverBodies, balls, pw.tag);

    a->ball->_internalState = r.get<BallState>();
    a->ball->_velocityImpulseCache = r.get<Vec>();
    if (!mainBall) Park(a, a->ball);
    LoadBody(a->ball->_rigidBody, r.get<RawBody>());
    for (uint32_t i = 0; i < nBalls; i++) {
        ExtraBall& e = balls[i]; const BallSnap& b = ballSnaps[i];
        if (b.built) {
            if (e.active) Unpark(e.ball);
            e.ball->_internalState = b.st; e.ball->_velocityImpulseCache = b.impulse; LoadBody(e.ball->_rigidBody, b.body);
        } else if (e.active) { BallState st; BodyIn(&e.start.body, st); Unpark(e.ball); e.ball->SetState(st); }
    }
    uint32_t nPads = r.get<uint32_t>();
    if (!r.ok || nPads != a->_boostPads.size()) return fail(-3);
    for (BoostPad* pad : a->_boostPads) pad->SetState(r.get<BoostPadState>());
    if (!r.ok) return fail(-3);
    a->tickCount = tick;

    FreeBalls(s->arena, s->balls);
    delete s->arena;
    FreeShapes(s->owned);
    s->arena = a;
    s->balls = std::move(balls);
    s->mainBall = mainBall;
    s->owned = std::move(owned);
    s->pieces = std::move(pieces);
    s->movers = std::move(movers);
    s->moverBodies = std::move(moverBodies);
    s->cfg = cfg;
    s->maxAABB = maxAABB;
    s->events.clear();
    RegisterCallbacks(s);
    return 0;
}

namespace {
constexpr uint32_t MOTION_MAGIC = 0x31544D4F; // "OMT1"
struct SlimBody { float pos[3], basis[9], vel[3], ang[3]; int32_t activation; };
SlimBody Slim(const btRigidBody& rb) {
    SlimBody o; const btTransform& t = rb.getWorldTransform();
    for (int i = 0; i < 3; i++) {
        o.pos[i] = t.getOrigin()[i]; o.vel[i] = rb.m_linearVelocity[i]; o.ang[i] = rb.m_angularVelocity[i];
        for (int k = 0; k < 3; k++) o.basis[i * 3 + k] = t.getBasis()[i][k];
    }
    o.activation = rb.getActivationState(); return o;
}
bool Finite(const SlimBody& b) { const float* f = b.pos; for (int i = 0; i < 18; i++) if (!std::isfinite(f[i]) || std::fabs(f[i]) > 1e6f) return false; return true; }
void Unslim(btRigidBody& rb, const SlimBody& b) {
    btTransform t; t.setOrigin(btVector3(b.pos[0], b.pos[1], b.pos[2]));
    t.setBasis(btMatrix3x3(b.basis[0], b.basis[1], b.basis[2], b.basis[3], b.basis[4], b.basis[5], b.basis[6], b.basis[7], b.basis[8]));
    rb.setWorldTransform(t); rb.setInterpolationWorldTransform(t);
    rb.m_linearVelocity = btVector3(b.vel[0], b.vel[1], b.vel[2]); rb.m_angularVelocity = btVector3(b.ang[0], b.ang[1], b.ang[2]);
    rb.setInterpolationLinearVelocity(rb.m_linearVelocity); rb.setInterpolationAngularVelocity(rb.m_angularVelocity);
    rb.updateInertiaTensor(); rb.forceActivationState(b.activation == ISLAND_SLEEPING ? ISLAND_SLEEPING : ACTIVE_TAG);
}
} // namespace

size_t ol_get_motion(ol_sim* s, uint8_t* buf, size_t cap) {
    Arena* a = s->arena; Writer w; auto cars = CarsById(a);
    w.put(MOTION_MAGIC); w.put((uint32_t)sizeof(CarState)); w.put(a->tickCount);
    w.put((uint32_t)cars.size()); w.put((uint32_t)s->balls.size()); w.put((uint32_t)a->_boostPads.size()); w.put((uint32_t)s->mainBall);
    w.put(Slim(a->ball->_rigidBody)); w.put(a->ball->_velocityImpulseCache);
    for (Car* c : cars) { w.put(c->id); w.put(c->controls); w.put(c->_internalState); w.put(c->_velocityImpulseCache); w.put(Slim(c->_rigidBody)); }
    for (const auto& e : s->balls) { w.put((uint32_t)e.active); w.put(Slim(e.ball->_rigidBody)); w.put(e.ball->_velocityImpulseCache); }
    for (BoostPad* pad : a->_boostPads) { BoostPadState ps = pad->GetState(); w.put((uint8_t)ps.isActive); w.put(ps.cooldown); }
    if (buf && cap >= w.d.size()) std::memcpy(buf, w.d.data(), w.d.size());
    return w.d.size();
}

int ol_set_motion(ol_sim* s, const uint8_t* buf, size_t len) {
    Arena* a = s->arena; Reader r{buf, len};
    if (r.get<uint32_t>() != MOTION_MAGIC || r.get<uint32_t>() != sizeof(CarState)) return -2;
    uint64_t tick = r.get<uint64_t>(); uint32_t nCars = r.get<uint32_t>(), nBalls = r.get<uint32_t>(), nPads = r.get<uint32_t>(); bool mainBall = r.get<uint32_t>() != 0;
    if (!r.ok || nCars != a->GetCars().size() || nBalls != s->balls.size() || nPads != a->_boostPads.size()) return -3;
    struct C { Car* car; CarControls controls; CarState st; Vec impulse; SlimBody body; };
    struct B { bool on; SlimBody body; Vec impulse; };
    // read and check everything first, so a bad packet changes nothing
    B ball; ball.on = mainBall; ball.body = r.get<SlimBody>(); ball.impulse = r.get<Vec>(); if (!Finite(ball.body)) return -4;
    std::vector<C> cars(nCars); for (auto& c : cars) { c.car = a->GetCar(r.get<uint32_t>()); c.controls = r.get<CarControls>(); c.st = r.get<CarState>(); c.impulse = r.get<Vec>(); c.body = r.get<SlimBody>(); if (!r.ok || !c.car || !Finite(c.body)) return -4; }
    std::vector<B> balls(nBalls); for (auto& b : balls) { b.on = r.get<uint32_t>() != 0; b.body = r.get<SlimBody>(); b.impulse = r.get<Vec>(); if (!r.ok || !Finite(b.body)) return -4; }
    if (r.i + (size_t)nPads * 5 > len) return -3;
    if (mainBall != s->mainBall) { if (mainBall) Unpark(a->ball); else Park(a, a->ball); s->mainBall = mainBall; }
    if (mainBall) { Unslim(a->ball->_rigidBody, ball.body); a->ball->_velocityImpulseCache = ball.impulse; }
    for (auto& c : cars) { c.car->controls = c.controls; c.car->_internalState = c.st; c.car->_velocityImpulseCache = c.impulse; Unslim(c.car->_rigidBody, c.body); }
    for (uint32_t i = 0; i < nBalls; i++) {
        ExtraBall& e = s->balls[i]; const B& b = balls[i];
        if (b.on != e.active) { if (b.on) Unpark(e.ball); else Park(a, e.ball); e.active = b.on; }
        if (b.on) { Unslim(e.ball->_rigidBody, b.body); e.ball->_velocityImpulseCache = b.impulse; }
    }
    for (BoostPad* pad : a->_boostPads) { BoostPadState ps = pad->GetState(); ps.isActive = r.get<uint8_t>() != 0; ps.cooldown = r.get<float>(); pad->SetState(ps); }
    a->tickCount = tick; return 0;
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
    for (uint32_t i = 0; i < s->balls.size(); i++) { ol_ball_state b[OL_MAX_BALLS]; ol_get_balls(s, b, OL_MAX_BALLS); mix(&b[i], sizeof b[i]); }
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

int ol_set_config(ol_sim* s, const ol_config* cfg) {
    if (cfg->mode != s->cfg.mode) return -1; // mode changes need a new sim
    s->cfg = *cfg;
    return Rebuild(s);
}

void ol_get_config(ol_sim* s, ol_config* out) { *out = s->cfg; }

int32_t ol_add_car_custom(ol_sim* s, const ol_hitbox_info* h, uint32_t team) {
    if (s->arena->GetCars().size() >= OL_MAX_CARS) return -1;
    for (int i = 0; i < 3; i++) if (!(h->hitbox_size[i] >= 10 && h->hitbox_size[i] <= 400)) return -2;
    if (!(h->front_wheel_radius >= 4 && h->front_wheel_radius <= 60 && h->back_wheel_radius >= 4 && h->back_wheel_radius <= 60)) return -2;
    CarConfig c = CAR_CONFIG_OCTANE;
    c.hitboxSize = Vec(h->hitbox_size[0], h->hitbox_size[1], h->hitbox_size[2]);
    c.hitboxPosOffset = Vec(h->hitbox_offset[0], h->hitbox_offset[1], h->hitbox_offset[2]);
    c.frontWheels.wheelRadius = h->front_wheel_radius;
    c.frontWheels.suspensionRestLength = h->front_suspension_rest;
    c.frontWheels.connectionPointOffset = Vec(h->front_wheel_offset[0], std::fabs(h->front_wheel_offset[1]), h->front_wheel_offset[2]);
    c.backWheels.wheelRadius = h->back_wheel_radius;
    c.backWheels.suspensionRestLength = h->back_suspension_rest;
    c.backWheels.connectionPointOffset = Vec(h->back_wheel_offset[0], std::fabs(h->back_wheel_offset[1]), h->back_wheel_offset[2]);
    // Make sure the broadphase cells fit this car (hitbox diagonal, plus wheels and margin)
    float need = std::sqrt(c.hitboxSize.x * c.hitboxSize.x + c.hitboxSize.y * c.hitboxSize.y + c.hitboxSize.z * c.hitboxSize.z) * 1.4f + 60.f;
    if (need > s->arena->GetArenaConfig().maxAABBLen) {
        s->maxAABB = std::max(s->maxAABB, need);
        if (Rebuild(s) != 0) return -3;
    }
    Car* car = s->arena->AddCar(team == OL_TEAM_ORANGE ? Team::ORANGE : Team::BLUE, c);
    return (int32_t)car->id;
}

int ol_add_static_mesh(ol_sim* s, const float* tris, uint32_t tri_count) {
    if (tri_count == 0 || tri_count > 200000) return -1;
    for (uint32_t i = 0; i < tri_count * 9; i++) if (!std::isfinite(tris[i]) || std::fabs(tris[i]) > 20000) return -2;
    s->pieces.emplace_back(tris, tris + tri_count * 9);
    return Rebuild(s);
}

int ol_add_mover(ol_sim* s, const float* tris, uint32_t tri_count, const ol_motion* motion) {
    if (tri_count == 0 || tri_count > 50000 || s->movers.size() >= OL_MAX_MOVERS) return -1;
    for (uint32_t i = 0; i < tri_count * 9; i++) if (!std::isfinite(tris[i]) || std::fabs(tris[i]) > 20000) return -2;
    ol_motion m = *motion;
    for (int i = 0; i < 3; i++) if (!(std::fabs(m.origin[i]) <= 20000) || !(std::fabs(m.travel[i]) <= 20000) || !std::isfinite(m.axis[i])) return -2;
    if ((m.travel_period && m.travel_period < 12) || (m.spin_period && std::abs((int64_t)m.spin_period) < 12) || m.travel_period > 1u << 20 || std::abs((int64_t)m.spin_period) > 1 << 20) return -2;
    float len = sqrtf(m.axis[0] * m.axis[0] + m.axis[1] * m.axis[1] + m.axis[2] * m.axis[2]);
    if (len < 1e-4f) { m.axis[0] = m.axis[1] = 0; m.axis[2] = 1; } else for (float& v : m.axis) v /= len;
    if (m.travel_period) m.travel_phase %= m.travel_period; else m.travel_phase = 0;
    s->movers.push_back(Mover{std::vector<float>(tris, tris + tri_count * 9), m});
    return Rebuild(s);
}

int32_t ol_add_ball(ol_sim* s, const ol_ball_config* c, const ol_ball_state* start) {
    if (s->balls.size() >= OL_MAX_BALLS) return -1;
    auto in = [](float v, float lo, float hi) { return v >= lo && v <= hi; };
    if (!in(c->radius, 10, 500) || !in(c->mass, 0.1f, 10000) || !in(c->max_speed, 0, 50000) || !in(c->drag, 0, 1) ||
        !in(c->restitution, 0, 2) || !in(c->friction, 0, 10) || !in(c->hit_force_scale, 0, 50) || !in(c->gravity_scale, -10, 10)) return -2;
    ExtraBall e; e.cfg = *c; e.start = *start; e.active = start->active != 0;
    s->balls.push_back(e);
    int r = Rebuild(s);
    return r ? r : (int32_t)s->balls.size() - 1;
}

int ol_set_extra_ball(ol_sim* s, uint32_t i, const ol_ball_state* in) {
    if (i >= s->balls.size() || !s->balls[i].ball) return -1;
    ExtraBall& e = s->balls[i];
    e.active = in->active != 0;
    if (!e.active) { Park(s->arena, e.ball); return 0; }
    BallState st; BodyIn(&in->body, st);
    Unpark(e.ball); e.ball->SetState(st);
    return 0;
}

uint32_t ol_get_balls(ol_sim* s, ol_ball_state* out, uint32_t cap) {
    uint32_t n = (uint32_t)std::min<size_t>(s->balls.size(), cap);
    for (uint32_t i = 0; i < n; i++) {
        ExtraBall& e = s->balls[i];
        std::memset(&out[i], 0, sizeof out[i]);
        out[i].active = e.active;
        if (!e.ball) { out[i].body = e.start.body; continue; }
        BallState saved = e.ball->_internalState;
        BodyOut(e.ball->GetState(), &out[i].body);
        e.ball->_internalState = saved;
    }
    return (uint32_t)s->balls.size();
}

void ol_enable_ball(ol_sim* s, int enabled) {
    if (s->mainBall == (enabled != 0)) return;
    s->mainBall = enabled != 0;
    if (enabled) Unpark(s->arena->ball); else Park(s->arena, s->arena->ball);
}

void ol_begin_edit(ol_sim* s) { s->batching = true; }
int ol_end_edit(ol_sim* s) {
    s->batching = false;
    if (!s->dirty) return 0;
    s->dirty = false;
    return Rebuild(s);
}

int ol_clear_static_meshes(ol_sim* s) {
    if (s->pieces.empty() && s->movers.empty()) return 0;
    s->pieces.clear(); s->movers.clear();
    return Rebuild(s);
}

uint32_t ol_arena_mesh_tri_count(void) { return (uint32_t)(g_arena_soup.size() / 9); }
const float* ol_arena_mesh_verts(void) { return g_arena_soup.data(); }

void* ol_alloc(size_t bytes) { return std::calloc(1, bytes); }
void ol_free(void* p) { std::free(p); }
size_t ol_sizeof_state(void) { return sizeof(ol_state); }
size_t ol_sizeof_config(void) { return sizeof(ol_config); }

} // extern "C"

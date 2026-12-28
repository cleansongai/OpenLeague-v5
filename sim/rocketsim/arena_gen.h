// OpenLeague original arena collision geometry.
// Generated procedurally from published community dimensions (RLBot wiki "Useful Game Values").
// Contains NO data from Rocket League. RocketSim adds the floor, ceiling and side-wall planes itself;
// this mesh supplies back walls, goals, corner walls and the curved floor/ceiling ramps.
#pragma once
#include <cstdint>
#include <vector>

namespace ol {

struct ArenaParams {
    float extent_x   = 4096.f;    // side walls at +-x
    float extent_y   = 5120.f;    // back walls at +-y
    float height     = 2048.f;    // ceiling
    float corner     = 8064.f;    // corner walls on |x| + |y| = corner
    float goal_half_w = 892.755f;
    float goal_h     = 642.775f;
    float goal_back  = 5990.f;    // back of the goal box (|y|)
    float ramp_r     = 256.f;     // radius of the curved floor/ceiling ramps (OpenLeague design value, tunable)
    int   ramp_steps = 8;         // segments per quarter circle
};

struct TriMesh {
    std::vector<float> verts;     // xyz per vertex
    std::vector<int32_t> tris;    // 3 indices per triangle
    void quad(const float a[3], const float b[3], const float c[3], const float d[3]);
};

TriMesh GenerateSoccarArena(const ArenaParams& p = {});

// Serialize to RocketSim's .cmf layout: int32 numTris, int32 numVerts, tris[], verts[] (verts converted to Bullet units)
std::vector<uint8_t> ToCollisionMeshFile(const TriMesh& m);

} // namespace ol

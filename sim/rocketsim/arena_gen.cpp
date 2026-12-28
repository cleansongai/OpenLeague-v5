#include "arena_gen.h"
#include <cmath>
#include <cstring>

namespace ol {

void TriMesh::quad(const float a[3], const float b[3], const float c[3], const float d[3]) {
    int32_t base = (int32_t)(verts.size() / 3);
    for (const float* v : {a, b, c, d}) verts.insert(verts.end(), v, v + 3);
    int32_t t[6] = {base, base + 1, base + 2, base, base + 2, base + 3};
    tris.insert(tris.end(), t, t + 6);
}

namespace {
struct V2 { float x, y; };

// Convex arena outline (counter-clockwise from above): side walls, corner walls, back walls.
std::vector<V2> Outline(const ArenaParams& p) {
    float X = p.extent_x, Y = p.extent_y, cx = p.corner - p.extent_y, cy = p.corner - p.extent_x;
    // cx: x where corner wall meets back wall; cy: y where corner wall meets side wall
    return { {X, -cy}, {X, cy}, {cx, Y}, {-cx, Y}, {-X, cy}, {-X, -cy}, {-cx, -Y}, {cx, -Y} };
}

// Inward-offset polygon (mitered) by distance d.
std::vector<V2> Inset(const std::vector<V2>& P, float d) {
    size_t n = P.size();
    std::vector<V2> nrm(n), out(n);
    for (size_t i = 0; i < n; i++) {
        V2 a = P[i], b = P[(i + 1) % n];
        float dx = b.x - a.x, dy = b.y - a.y, len = std::sqrt(dx * dx + dy * dy);
        nrm[i] = {-dy / len, dx / len}; // left normal = inward for CCW
    }
    for (size_t i = 0; i < n; i++) {
        V2 n0 = nrm[(i + n - 1) % n], n1 = nrm[i];
        float k = d / (1.f + n0.x * n1.x + n0.y * n1.y);
        out[i] = {P[i].x + (n0.x + n1.x) * k, P[i].y + (n0.y + n1.y) * k};
    }
    return out;
}

bool IsBackWallEdge(const V2& a, const V2& b, float Y) {
    return std::fabs(a.y - b.y) < 1e-3f && std::fabs(std::fabs(a.y) - Y) < 400.f;
}
} // namespace

TriMesh GenerateSoccarArena(const ArenaParams& p) {
    TriMesh m;
    const auto outline = Outline(p);
    const size_t n = outline.size();
    const float H = p.height, R = p.ramp_r, GW = p.goal_half_w, GH = p.goal_h;

    // --- Curved ramps (floor and ceiling): stack of inset rings, quarter circle profile ---
    for (int ceiling = 0; ceiling < 2; ceiling++) {
        std::vector<std::vector<V2>> rings;
        std::vector<float> zs;
        for (int k = 0; k <= p.ramp_steps; k++) {
            float th = (float)k / p.ramp_steps * (float)M_PI_2;
            float d = R * (1.f - std::sin(th));
            float z = R * (1.f - std::cos(th));
            rings.push_back(Inset(outline, d));
            zs.push_back(ceiling ? H - z : z);
        }
        for (int k = 0; k < p.ramp_steps; k++) {
            const auto &r0 = rings[k], &r1 = rings[k + 1];
            for (size_t i = 0; i < n; i++) {
                size_t j = (i + 1) % n;
                V2 a0 = r0[i], b0 = r0[j], a1 = r1[i], b1 = r1[j];
                bool back = IsBackWallEdge(outline[i], outline[j], p.extent_y);
                auto emit = [&](V2 s0, V2 e0, V2 s1, V2 e1) {
                    float A[3] = {s0.x, s0.y, zs[k]}, B[3] = {e0.x, e0.y, zs[k]};
                    float C[3] = {e1.x, e1.y, zs[k + 1]}, D[3] = {s1.x, s1.y, zs[k + 1]};
                    m.quad(A, B, C, D);
                };
                if (back && !ceiling) {
                    // Leave the goal mouth open: split the back-wall ramp at the goal posts
                    float dir = (b0.x > a0.x) ? 1.f : -1.f;
                    V2 p0a = {-dir * GW, a0.y}, p0b = {dir * GW, a0.y};
                    V2 p1a = {-dir * GW, a1.y}, p1b = {dir * GW, a1.y};
                    emit(a0, p0a, a1, p1a);
                    emit(p0b, b0, p1b, b1);
                } else {
                    emit(a0, b0, a1, b1);
                }
            }
        }
    }

    // --- Vertical walls: corner walls (full height) and back walls with goal openings ---
    for (size_t i = 0; i < n; i++) {
        V2 a = outline[i], b = outline[(i + 1) % n];
        bool side = std::fabs(a.x - b.x) < 1e-3f; // side walls are RocketSim planes
        if (side) continue;
        if (IsBackWallEdge(a, b, p.extent_y)) {
            float y = a.y, l = std::fmin(a.x, b.x), r = std::fmax(a.x, b.x);
            float q1[3] = {l, y, 0}, q2[3] = {-GW, y, 0}, q3[3] = {-GW, y, H}, q4[3] = {l, y, H};
            m.quad(q1, q2, q3, q4);
            float w1[3] = {GW, y, 0}, w2[3] = {r, y, 0}, w3[3] = {r, y, H}, w4[3] = {GW, y, H};
            m.quad(w1, w2, w3, w4);
            float t1[3] = {-GW, y, GH}, t2[3] = {GW, y, GH}, t3[3] = {GW, y, H}, t4[3] = {-GW, y, H};
            m.quad(t1, t2, t3, t4);
        } else {
            float A[3] = {a.x, a.y, 0}, B[3] = {b.x, b.y, 0}, C[3] = {b.x, b.y, H}, D[3] = {a.x, a.y, H};
            m.quad(A, B, C, D);
        }
    }

    // --- Goal boxes (floor is RocketSim's infinite floor plane) ---
    for (float s : {1.f, -1.f}) {
        float y0 = s * p.extent_y, y1 = s * p.goal_back;
        for (float xs : {-GW, GW}) { // side walls of the goal
            float A[3] = {xs, y0, 0}, B[3] = {xs, y1, 0}, C[3] = {xs, y1, GH}, D[3] = {xs, y0, GH};
            m.quad(A, B, C, D);
        }
        float r1[3] = {-GW, y0, GH}, r2[3] = {GW, y0, GH}, r3[3] = {GW, y1, GH}, r4[3] = {-GW, y1, GH};
        m.quad(r1, r2, r3, r4); // roof
        float b1[3] = {-GW, y1, 0}, b2[3] = {GW, y1, 0}, b3[3] = {GW, y1, GH}, b4[3] = {-GW, y1, GH};
        m.quad(b1, b2, b3, b4); // back
    }
    return m;
}

std::vector<uint8_t> ToCollisionMeshFile(const TriMesh& m) {
    int32_t nt = (int32_t)(m.tris.size() / 3), nv = (int32_t)(m.verts.size() / 3);
    std::vector<uint8_t> out(8 + m.tris.size() * 4 + m.verts.size() * 4);
    uint8_t* w = out.data();
    std::memcpy(w, &nt, 4); std::memcpy(w + 4, &nv, 4); w += 8;
    std::memcpy(w, m.tris.data(), m.tris.size() * 4); w += m.tris.size() * 4;
    // RocketSim reads mesh vertices in Bullet units (1 BT = 50 uu)
    std::vector<float> bt(m.verts.size());
    for (size_t i = 0; i < bt.size(); i++) bt[i] = m.verts[i] / 50.f;
    std::memcpy(w, bt.data(), bt.size() * 4);
    return out;
}

} // namespace ol

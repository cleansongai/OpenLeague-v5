/* Open-world (void) maps and moving pieces: cars ride platforms, spinners push cars and the ball, and
 * rollback stays bit-exact. Prints MOVERS_HASH for cross-platform comparison. */
#include "../interface/ol_sim.h"
#include "test_inputs.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
static int fails = 0;
#define CHECK(c, ...) do { int ok_ = (c); printf(ok_ ? "ok   " : "FAIL "); printf(__VA_ARGS__); printf("\n"); if (!ok_) fails++; } while (0)
static void box(float* o, float x0, float y0, float z0, float x1, float y1, float z1) {
    float v[8][3] = {{x0,y0,z0},{x1,y0,z0},{x1,y1,z0},{x0,y1,z0},{x0,y0,z1},{x1,y0,z1},{x1,y1,z1},{x0,y1,z1}};
    int f[12][3] = {{0,2,1},{0,3,2},{4,5,6},{4,6,7},{0,5,4},{0,1,5},{1,6,5},{1,2,6},{2,7,6},{2,3,7},{3,4,7},{3,0,4}};
    for (int t = 0; t < 12; t++) for (int k = 0; k < 3; k++) memcpy(o + t * 9 + k * 3, v[f[t][k]], 12);
}
static ol_state st;
static ol_sim* world(void) { ol_config c; ol_config_default(&c, OL_MODE_VOID); return ol_create(&c); }
static void place(ol_sim* s, uint32_t id, float x, float y, float z) {
    ol_get_state(s, &st);
    for (uint32_t i = 0; i < st.n_cars; i++) if (st.cars[i].id == id) {
        ol_car_state c = st.cars[i]; memset(&c.body, 0, sizeof c.body);
        c.body.pos[0] = x; c.body.pos[1] = y; c.body.pos[2] = z; c.body.rot[0] = c.body.rot[4] = c.body.rot[8] = 1; c.boost = 100;
        ol_set_car(s, id, &c);
    }
}
static void park_ball(ol_sim* s, float x, float y, float z) { ol_body b; memset(&b, 0, sizeof b); b.pos[0] = x; b.pos[1] = y; b.pos[2] = z; b.vel[2] = -0.01f; b.rot[0] = b.rot[4] = b.rot[8] = 1; ol_set_ball(s, &b); }

int main(void) {
    ol_init();
    float t[108];
    { /* a floor far outside the stadium, above and beyond its walls */
        ol_sim* s = world(); box(t, 14000, 14000, 5000, 18000, 18000, 5200);
        CHECK(ol_add_static_mesh(s, t, 12) == 0, "floor at 16000,16000,5200 in an open world");
        int id = ol_add_car(s, 0, 0); park_ball(s, 16800, 16800, 5400); place(s, id, 16000, 16000, 5230); ol_step(s, 360); ol_get_state(s, &st);
        CHECK(fabsf(st.cars[0].body.pos[2] - 5217) < 2 && st.cars[0].on_ground, "car stands on it (z=%.1f)", st.cars[0].body.pos[2]);
        CHECK(fabsf(st.ball.pos[2] - 5291.25f) < 5, "ball rests on it (z=%.1f)", st.ball.pos[2]);
        ol_destroy(s);
    }
    { /* elevator + sideways platform */
        ol_sim* s = world(); box(t, -400, -400, -50, 400, 400, 0);
        ol_motion m; memset(&m, 0, sizeof m); m.travel[1] = 2000; m.travel[2] = 800; m.travel_period = 960;
        CHECK(ol_add_mover(s, t, 12, &m) == 0, "platform moving 2000 across and 800 up");
        int id = ol_add_car(s, 0, 0); park_ball(s, 3000, 3000, 3000); place(s, id, 0, 0, 18);
        float maxoff = 0, maxz = 0;
        for (int i = 0; i < 480; i++) { ol_step(s, 1); ol_get_state(s, &st);
            float k = 0.5f - 0.5f * cosf(6.2831853f * (i + 1) / 960.f); float dy = fabsf(st.cars[0].body.pos[1] - 2000 * k), dz = fabsf(st.cars[0].body.pos[2] - 800 * k - 17);
            if (dy > maxoff) maxoff = dy; if (dz > maxz) maxz = dz; }
        /* RL tyres grip in proportion to slip speed, so some creep under acceleration (peak ~620 uu/s^2 here) is expected */
        CHECK(maxoff < 200, "parked car is carried along (slips at most %.1f uu)", maxoff);
        CHECK(maxz < 6, "and stays on the deck (height error at most %.1f uu)", maxz);
        ol_destroy(s);
    }
    { /* spinning bar knocks a car and the ball */
        ol_sim* s = world(); box(t, -3000, -3000, -100, 3000, 3000, 0); ol_add_static_mesh(s, t, 12);
        box(t, -1200, -40, 0, 1200, 40, 160); ol_motion m; memset(&m, 0, sizeof m); m.axis[2] = 1; m.spin_period = 480; m.origin[2] = 5;
        ol_add_mover(s, t, 12, &m);
        int id = ol_add_car(s, 0, 0); place(s, id, 0, 900, 18); park_ball(s, 0, -900, 93);
        float vc = 0, vb = 0;
        for (int i = 0; i < 200; i++) { ol_step(s, 1); ol_get_state(s, &st); float a = hypotf(st.cars[0].body.vel[0], st.cars[0].body.vel[1]), b = hypotf(st.ball.vel[0], st.ball.vel[1]); if (a > vc) vc = a; if (b > vb) vb = b; }
        CHECK(vc > 500 && vc < 4000, "bar sweeps the car away (peak %.0f uu/s)", vc);
        CHECK(vb > 500 && vb < 6001, "bar sweeps the ball away (peak %.0f uu/s)", vb);
        ol_destroy(s);
    }
    { /* determinism + rollback with movers, batch edits */
        ol_sim* s[2];
        for (int k = 0; k < 2; k++) {
            s[k] = world(); if (k == 0) ol_begin_edit(s[k]);
            box(t, -4000, -4000, -100, 4000, 4000, 0); ol_add_static_mesh(s[k], t, 12);
            box(t, -900, -40, 0, 900, 40, 160); ol_motion m; memset(&m, 0, sizeof m); m.axis[2] = 1; m.spin_period = -600; m.travel[0] = 700; m.travel_period = 777; m.travel_phase = 100;
            ol_add_mover(s[k], t, 12, &m); if (k == 0) ol_end_edit(s[k]);
            int a = ol_add_car(s[k], 0, 0), b = ol_add_car(s[k], 1, 1); place(s[k], a, 0, 1500, 18); place(s[k], b, 0, -1500, 18); park_ball(s[k], 0, 600, 93);
        }
        #define RUN(q, from, to) for (uint32_t i = from; i < to; i++) { ol_get_state(q, &st); for (uint32_t c = 0; c < st.n_cars; c++) { ol_input in = test_input(i, &st, c); ol_set_input(q, st.cars[c].id, &in); } ol_step(q, 1); }
        RUN(s[0], 0, 700) RUN(s[1], 0, 700)
        size_t n = ol_snapshot(s[0], NULL, 0); uint8_t* snap = malloc(n); ol_snapshot(s[0], snap, n);
        RUN(s[0], 700, 2000) RUN(s[1], 700, 2000)
        uint64_t h = ol_state_hash(s[0]);
        CHECK(h == ol_state_hash(s[1]), "batched and one-by-one edits give the same run");
        CHECK(ol_restore(s[0], snap, n) == 0, "restore"); RUN(s[0], 700, 2000)
        CHECK(ol_state_hash(s[0]) == h, "rollback with moving pieces is exact");
        printf("MOVERS_HASH=%016llx\n", (unsigned long long)h);
    }
    printf(fails ? "RESULT: FAIL (%d)\n" : "RESULT: PASS\n", fails);
    return fails != 0;
}

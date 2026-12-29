/* Extra balls: own physics, bouncing off the world, cars, each other and movers, parking, and exact rollback. */
#include "../interface/ol_sim.h"
#include "test_inputs.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
static int fails = 0;
#define CHECK(c, ...) do { int ok_ = (c); printf(ok_ ? "ok   " : "FAIL "); printf(__VA_ARGS__); printf("\n"); if (!ok_) fails++; } while (0)
static ol_state st; static ol_ball_state bs[OL_MAX_BALLS];
static ol_ball_config std_ball(void) { ol_ball_config c = {91.25f, 30, 6000, 0.03f, 0.6f, 0.35f, 1, 1}; return c; }
static ol_ball_state at(float x, float y, float z, float vz) { ol_ball_state b; memset(&b, 0, sizeof b); b.active = 1; b.body.pos[0] = x; b.body.pos[1] = y; b.body.pos[2] = z; b.body.vel[2] = vz; b.body.rot[0] = b.body.rot[4] = b.body.rot[8] = 1; return b; }
static ol_sim* arena(uint32_t mode) { ol_config c; ol_config_default(&c, mode); return ol_create(&c); }
static void car_at(ol_sim* s, uint32_t id, float x, float y, float vx) {
    ol_get_state(s, &st); for (uint32_t i = 0; i < st.n_cars; i++) if (st.cars[i].id == id) { ol_car_state c = st.cars[i]; memset(&c.body, 0, sizeof c.body);
        c.body.pos[0] = x; c.body.pos[1] = y; c.body.pos[2] = 17; c.body.vel[0] = vx; c.body.rot[0] = c.body.rot[4] = c.body.rot[8] = 1; c.on_ground = 1; c.boost = 100; ol_set_car(s, id, &c); }
}
static float bounce(ol_ball_config c, float x) { /* apex after the first bounce from 1000 uu */
    ol_sim* s = arena(OL_MODE_SOCCAR); ol_ball_state b = at(x, 1000, 1000, -1); int i = ol_add_ball(s, &c, &b); float top = 0; int hit = 0, prev = -1;
    for (int t = 0; t < 1200; t++) { ol_step(s, 1); ol_get_balls(s, bs, 64); float vz = bs[i].body.vel[2]; if (vz > 0 && prev < 0) hit++; prev = vz > 0 ? 1 : -1; if (hit == 1 && bs[i].body.pos[2] > top) top = bs[i].body.pos[2]; }
    ol_destroy(s); return top;
}
int main(void) {
    ol_init();
    { /* a standard extra ball behaves exactly like the main ball */
        ol_sim* s = arena(OL_MODE_SOCCAR); ol_ball_config c = std_ball(); ol_config d; ol_config_default(&d, OL_MODE_SOCCAR); c.mass = d.ball_mass; c.radius = d.ball_radius; c.max_speed = d.ball_max_speed; c.drag = d.ball_drag; c.hit_force_scale = d.ball_hit_force_scale;
        ol_ball_state b = at(1500, 1000, 900, -1); int i = ol_add_ball(s, &c, &b); ol_body m = b.body; m.pos[0] = -1500; ol_set_ball(s, &m); float worst = 0;
        for (int t = 0; t < 600; t++) { ol_step(s, 1); ol_get_state(s, &st); ol_get_balls(s, bs, 64); float e = fabsf(st.ball.pos[2] - bs[i].body.pos[2]); if (e > worst) worst = e; }
        CHECK(i == 0 && worst < 0.5f, "standard extra ball falls and bounces like the main ball (difference %.3f uu)", worst); ol_destroy(s);
    }
    { ol_ball_config lo = std_ball(), hi = std_ball(); lo.restitution = 0.1f; hi.restitution = 0.95f; float a = bounce(lo, 0), b = bounce(hi, 0); CHECK(a < 200 && b > 700, "bounciness is per ball (%.0f vs %.0f uu high)", a, b);
      ol_ball_config g = std_ball(); g.gravity_scale = 0; ol_sim* s = arena(OL_MODE_SOCCAR); ol_ball_state q = at(0, 1000, 1000, -0.01f); int i = ol_add_ball(s, &g, &q); ol_step(s, 240); ol_get_balls(s, bs, 64); CHECK(fabsf(bs[i].body.pos[2] - 1000) < 1, "zero gravity ball floats (z=%.1f)", bs[i].body.pos[2]); ol_destroy(s); }
    { /* car hits: light flies, heavy barely moves; both big and small */
        float v[3]; ol_ball_config c[3]; for (int k = 0; k < 3; k++) c[k] = std_ball(); c[1].mass = 1000; c[1].hit_force_scale = 0; c[2].radius = 300;
        for (int k = 0; k < 3; k++) { ol_sim* s = arena(OL_MODE_SOCCAR); ol_enable_ball(s, 0); ol_ball_state b = at(0, 1000, c[k].radius + 1, 0); int i = ol_add_ball(s, &c[k], &b); int id = ol_add_car(s, 0, 0); car_at(s, id, -900, 1000, 1500); ol_input in = {.throttle = 1}; ol_set_input(s, id, &in); v[k] = 0;
            for (int t = 0; t < 120; t++) { ol_step(s, 1); ol_get_balls(s, bs, 64); float q = bs[i].body.vel[0]; if (q > v[k]) v[k] = q; } ol_destroy(s); }
        CHECK(v[0] > 1200 && v[1] < 500 && v[1] > 5, "weight and hit power are per ball (normal %.0f, heavy %.0f uu/s)", v[0], v[1]); CHECK(v[2] > 500, "a 300 uu ball can be hit (%.0f uu/s)", v[2]);
    }
    { /* ball hits ball */
        ol_sim* s = arena(OL_MODE_SOCCAR); ol_enable_ball(s, 0); ol_ball_config c = std_ball(); ol_ball_state a = at(0, 1000, 93, 0), b = at(-600, 1000, 93, 0); b.body.vel[0] = 1500; ol_add_ball(s, &c, &a); ol_add_ball(s, &c, &b); ol_step(s, 90); ol_get_balls(s, bs, 64);
        CHECK(bs[0].body.vel[0] > 500 && bs[1].body.vel[0] < bs[0].body.vel[0], "balls knock each other (%.0f, %.0f)", bs[0].body.vel[0], bs[1].body.vel[0]);
        ol_get_state(s, &st); CHECK(st.ball.pos[2] < -500, "main ball is out of play"); ol_reset_kickoff(s, 3); ol_step(s, 60); ol_get_state(s, &st); CHECK(st.ball.pos[2] < -500, "and stays out after a kickoff");
        ol_enable_ball(s, 1); ol_reset_kickoff(s, 3); ol_step(s, 5); ol_get_state(s, &st); CHECK(fabsf(st.ball.pos[2] - 93) < 3, "and comes back when enabled"); 
        int id = ol_add_car(s, 0, 0); ol_ball_state off; memset(&off, 0, sizeof off); ol_set_extra_ball(s, 0, &off); ol_set_extra_ball(s, 1, &off); ol_reset_kickoff(s, 1); car_at(s, id, -2000, 1000, 2000); ol_step(s, 60); ol_get_balls(s, bs, 64); CHECK(!bs[0].active && !bs[1].active && bs[0].body.pos[2] < -500, "switched-off balls are gone"); ol_destroy(s);
    }
    { /* exact rollback, with cars, movers, 12 balls of different kinds, some switched mid-run */
        ol_sim* s[2]; for (int k = 0; k < 2; k++) { s[k] = arena(OL_MODE_SOCCAR); ol_begin_edit(s[k]);
            float t[18] = {-800,-40,0, 800,-40,0, 800,-40,200, -800,-40,0, 800,-40,200, -800,-40,200}; ol_motion m; memset(&m, 0, sizeof m); m.axis[2] = 1; m.spin_period = 480; m.origin[2] = 5; ol_add_mover(s[k], t, 2, &m);
            for (int i = 0; i < 12; i++) { ol_ball_config c = std_ball(); c.radius = 50 + 15 * i; c.mass = 5 + 10 * i; c.restitution = 0.3f + 0.05f * i; c.gravity_scale = i % 4 ? 1 : 0.4f; ol_ball_state b = at(-1500 + 300 * i, (i % 3) * 700 - 700, 300 + 40 * i, -1); b.active = i != 5; ol_add_ball(s[k], &c, &b); }
            ol_end_edit(s[k]); for (int i = 0; i < 4; i++) ol_add_car(s[k], i, i & 1); ol_reset_kickoff(s[k], 2); }
        #define RUN(q, from, to) for (uint32_t i = from; i < to; i++) { ol_get_state(q, &st); for (uint32_t c = 0; c < st.n_cars; c++) { ol_input in = test_input(i, &st, c); ol_set_input(q, st.cars[c].id, &in); } \
            if (i == 900) { ol_ball_state b = at(0, 0, 900, -1); ol_set_extra_ball(q, 5, &b); } if (i == 1100) { ol_ball_state b; memset(&b, 0, sizeof b); ol_set_extra_ball(q, 2, &b); } ol_step(q, 1); }
        RUN(s[0], 0, 700) RUN(s[1], 0, 700) size_t n = ol_snapshot(s[0], NULL, 0); uint8_t* snap = malloc(n); ol_snapshot(s[0], snap, n); RUN(s[0], 700, 2000) RUN(s[1], 700, 2000)
        uint64_t h = ol_state_hash(s[0]); CHECK(h == ol_state_hash(s[1]), "two runs match"); CHECK(ol_restore(s[0], snap, n) == 0, "restore"); RUN(s[0], 700, 2000) CHECK(ol_state_hash(s[0]) == h, "rollback with 12 balls is exact"); printf("BALLS_HASH=%016llx\n", (unsigned long long)h);
        int ok = 1; ol_get_balls(s[0], bs, 64); for (int i = 0; i < 12; i++) if (bs[i].active && (!isfinite(bs[i].body.pos[2]) || bs[i].body.pos[2] < 0 || bs[i].body.pos[2] > 2100)) ok = 0; CHECK(ok, "every ball is still inside the stadium");
    }
    printf(fails ? "RESULT: FAIL (%d)\n" : "RESULT: PASS\n", fails); return fails != 0;
}

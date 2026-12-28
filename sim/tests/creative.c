/* Creative-mode API test: arena pieces collide, custom hitbox cars work, live config changes apply,
 * and rollback stays bit-exact across all of them. Prints CREATIVE_HASH for cross-platform comparison. */
#include "../interface/ol_sim.h"
#include "test_inputs.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

static int fails = 0;
#define CHECK(c, ...) do { int ok_ = (c); printf(ok_ ? "ok   " : "FAIL "); printf(__VA_ARGS__); printf("\n"); if (!ok_) fails++; } while (0)

/* Axis-aligned box as 12 triangles (uu) */
static int box(float* o, float x0, float y0, float z0, float x1, float y1, float z1) {
    float v[8][3] = {{x0,y0,z0},{x1,y0,z0},{x1,y1,z0},{x0,y1,z0},{x0,y0,z1},{x1,y0,z1},{x1,y1,z1},{x0,y1,z1}};
    int f[12][3] = {{0,1,2},{0,2,3},{4,6,5},{4,7,6},{0,4,5},{0,5,1},{1,5,6},{1,6,2},{2,6,7},{2,7,3},{3,7,4},{3,4,0}};
    for (int t = 0; t < 12; t++) for (int k = 0; k < 3; k++) memcpy(o + t * 9 + k * 3, v[f[t][k]], 12);
    return 12;
}

static void drive(ol_sim* s, uint32_t from, uint32_t to) {
    static ol_state st;
    for (uint32_t t = from; t < to; t++) {
        ol_get_state(s, &st);
        for (uint32_t i = 0; i < st.n_cars; i++) { ol_input in = test_input(t, &st, i); ol_set_input(s, st.cars[i].id, &in); }
        ol_step(s, 1);
    }
}

static ol_sim* build(void) {
    ol_sim* s = ol_create(NULL);
    float tris[12 * 9];
    box(tris, -1500, 1500, 0, -500, 2500, 300);             /* a block on the blue-left */
    CHECK(ol_add_static_mesh(s, tris, 12) == 0, "add block piece");
    ol_hitbox_info h; ol_get_hitbox(OL_HITBOX_OCTANE, &h);
    h.hitbox_size[0] = 160; h.hitbox_size[2] = 30; h.front_wheel_radius = 14;  /* long, flat custom car */
    int32_t id = ol_add_car_custom(s, &h, OL_TEAM_BLUE);
    CHECK(id > 0, "custom hitbox car (id %d)", id);
    ol_add_car(s, OL_HITBOX_DOMINUS, OL_TEAM_ORANGE);
    ol_reset_kickoff(s, 3);
    return s;
}

int main(void) {
    ol_init();
    static ol_state st;

    /* 1) The block collides: drop the ball on it */
    {
        ol_sim* s = build();
        ol_body b; ol_get_state(s, &st); b = st.ball;
        b.pos[0] = -1000; b.pos[1] = 2000; b.pos[2] = 900; b.vel[0] = b.vel[1] = 0; b.vel[2] = -1; /* zero velocity = asleep */
        ol_set_ball(s, &b);
        float minz = 1e9f;
        for (int t = 0; t < 1200; t++) { ol_step(s, 1); ol_get_state(s, &st); if (st.ball.pos[2] < minz) minz = st.ball.pos[2]; }
        CHECK(minz > 300 + 91.25f - 4, "ball never sinks into the block (lowest z=%.1f)", minz);
        CHECK(fabsf(st.ball.pos[2] - (300 + 91.25f)) < 4, "ball comes to rest on top of the block (z=%.1f)", st.ball.pos[2]);
        ol_destroy(s);
    }

    /* 2) Live config change applies */
    {
        ol_sim* s = build();
        ol_config c; ol_get_config(s, &c);
        c.gravity_z = -200; c.ball_radius = 140;
        CHECK(ol_set_config(s, &c) == 0, "set_config (moon gravity, big ball)");
        ol_body b; ol_get_state(s, &st); b = st.ball; b.pos[2] = 1000; b.vel[2] = -0.01f; ol_set_ball(s, &b);
        ol_step(s, 120);
        ol_get_state(s, &st);
        /* free fall 1 s at -200 uu/s^2 with drag: about 100 uu */
        CHECK(st.ball.pos[2] > 850 && st.ball.pos[2] < 920, "low gravity fall (z=%.1f after 1 s)", st.ball.pos[2]);
        ol_get_config(s, &c);
        CHECK(fabsf(c.ball_radius - 140) < 1e-3, "config readback");
        ol_destroy(s);
    }

    /* 3) Determinism + rollback across a live config change, with pieces and a custom car */
    ol_sim* a = build(); ol_sim* b2 = build();
    drive(a, 0, 1200); drive(b2, 0, 1200);
    size_t n = ol_snapshot(a, NULL, 0); uint8_t* snap = malloc(n); ol_snapshot(a, snap, n);
    ol_config c; ol_get_config(a, &c); c.gravity_z = -400; c.boost_accel_ground *= 1.5f;
    ol_set_config(a, &c); ol_set_config(b2, &c);
    drive(a, 1200, 3600); drive(b2, 1200, 3600);
    uint64_t h_end = ol_state_hash(a);
    CHECK(h_end == ol_state_hash(b2), "two runs with live edits match");
    ol_restore(a, snap, n);                 /* back to before the edit */
    ol_set_config(a, &c);
    drive(a, 1200, 3600);
    CHECK(ol_state_hash(a) == h_end, "rollback across a config change is exact");
    ol_sim* fresh = ol_create(NULL); ol_restore(fresh, snap, n);
    ol_get_config(fresh, &c);
    CHECK(fabsf(c.gravity_z + 650) < 1e-3, "snapshot carries the config");
    ol_get_config(a, &c); ol_set_config(fresh, &c);
    drive(fresh, 1200, 3600);
    CHECK(ol_state_hash(fresh) == h_end, "fresh instance restores pieces + custom car exactly");
    ol_get_state(a, &st);
    printf("CREATIVE_HASH=%016llx (ball %.0f,%.0f,%.0f)\n", (unsigned long long)h_end, st.ball.pos[0], st.ball.pos[1], st.ball.pos[2]);
    printf(fails ? "RESULT: FAIL (%d)\n" : "RESULT: PASS\n", fails);
    return fails != 0;
}

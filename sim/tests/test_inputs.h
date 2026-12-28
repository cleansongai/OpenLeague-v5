/* Shared scripted test inputs. Pure functions of (tick, state): no libm calls, so every platform
 * computes exactly the same inputs. */
#ifndef OL_TEST_INPUTS_H
#define OL_TEST_INPUTS_H
#include "../interface/ol_sim.h"
#include <math.h>

/* Deterministic scripted inputs: pure function of (tick, car index). */
static inline ol_input script(uint32_t tick, int car) {
    ol_input in = {0};
    uint32_t phase = (tick / 90 + car * 7) % 12;
    in.throttle = (phase < 9) ? 1.f : -0.5f;
    /* triangle wave instead of sinf(): test inputs must not depend on the platform's libm */
    int32_t tri = (int32_t)((tick * 3 + (uint32_t)car * 97) % 400) - 200;
    in.steer = (float)(tri < 0 ? -tri : tri) / 125.f - 0.8f;
    in.boost = (phase % 3) == 0;
    in.jump = (phase == 5 || phase == 6) && (tick % 90) < 12;
    in.pitch = (phase == 6) ? -1.f : 0.f;
    in.handbrake = phase == 10;
    return in;
}

/* Ball-chasing input: steer toward the ball (a deterministic function of state). */
static inline ol_input chase(const ol_state* st, uint32_t i) {
    ol_input in = {0};
    const ol_body* c = &st->cars[i].body;
    float dx = st->ball.pos[0] - c->pos[0], dy = st->ball.pos[1] - c->pos[1];
    float fx = c->rot[0], fy = c->rot[1], rx = c->rot[3], ry = c->rot[4];
    float side = dx * rx + dy * ry, ahead = dx * fx + dy * fy;
    float denom = fabsf(side) + fabsf(ahead) + 1e-3f;      /* no atan2f: keep inputs libm-free */
    float steer = (ahead < 0.f ? (side < 0.f ? -1.f : 1.f) : side / denom * 2.f);
    in.steer = steer > 1.f ? 1.f : (steer < -1.f ? -1.f : steer);
    in.throttle = 1.f;
    in.boost = fabsf(in.steer) < 0.3f;
    return in;
}

/* kickoff and every 20 s: chase the ball for 4 s, otherwise the scripted pattern */
static inline ol_input test_input(uint32_t t, const ol_state* st, uint32_t i) {
    return (t % 2400) < 480 ? chase(st, i) : script(t, (int)i);
}

static inline ol_sim* make_match(void) {
    ol_config cfg;
    ol_config_default(&cfg, OL_MODE_SOCCAR);
    ol_sim* s = ol_create(&cfg);
    ol_add_car(s, OL_HITBOX_OCTANE, OL_TEAM_BLUE);
    ol_add_car(s, OL_HITBOX_DOMINUS, OL_TEAM_BLUE);
    ol_add_car(s, OL_HITBOX_OCTANE, OL_TEAM_ORANGE);
    ol_add_car(s, OL_HITBOX_PLANK, OL_TEAM_ORANGE);
    ol_reset_kickoff(s, 42);
    return s;
}
#endif

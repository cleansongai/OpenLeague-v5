/* Cross-platform probe: prints exact (hex-float) state for the first ticks so builds can be diffed. */
#include "../interface/ol_sim.h"
#include <stdio.h>
static void dump(ol_sim* s, const char* tag) {
    static ol_state st; ol_get_state(s, &st);
    printf("%s tick=%llu hash=%016llx ball=%a,%a,%a", tag, (unsigned long long)st.tick, (unsigned long long)ol_state_hash(s), st.ball.pos[0], st.ball.pos[1], st.ball.pos[2]);
    for (uint32_t i = 0; i < st.n_cars; i++) printf(" | car%u %a,%a,%a v=%a,%a,%a", st.cars[i].id, st.cars[i].body.pos[0], st.cars[i].body.pos[1], st.cars[i].body.pos[2], st.cars[i].body.vel[0], st.cars[i].body.vel[1], st.cars[i].body.vel[2]);
    printf("\n");
}
int main(void) {
    ol_init();
    ol_config cfg; ol_config_default(&cfg, OL_MODE_SOCCAR);
    printf("cfg grav=%a ballR=%a mass=%a\n", cfg.gravity_z, cfg.ball_radius, cfg.car_mass);
    ol_sim* s = ol_create(&cfg);
    ol_add_car(s, OL_HITBOX_OCTANE, OL_TEAM_BLUE);
    dump(s, "added");
    ol_reset_kickoff(s, 42);
    dump(s, "kickoff");
    ol_input in = {0}; in.throttle = 1;
    for (int t = 0; t < 3; t++) { ol_set_input(s, 1, &in); ol_step(s, 1); dump(s, "step"); }
    return 0;
}

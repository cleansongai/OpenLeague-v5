/* Headless determinism test for the OpenLeague sim interface.
 * Runs a scripted 2v2 match twice and checks the state hashes match tick for tick,
 * then checks snapshot/restore replays identically (rollback correctness).
 * Prints the final hash so builds on other platforms (WASM) can compare. */
#include "../interface/ol_sim.h"
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include "test_inputs.h"

#define TICKS 120 * 60   /* one minute of game time */

static void drive(ol_sim* s, ol_state* st, uint32_t from, uint32_t to) {
    for (uint32_t t = from; t < to; t++) {
        ol_get_state(s, st);
        for (uint32_t i = 0; i < st->n_cars; i++) {
            ol_input in = test_input(t, st, i);
            ol_set_input(s, st->cars[i].id, &in);
        }
        ol_step(s, 1);
    }
}

int main(void) {
    if (ol_init() != 0) { printf("FAIL init\n"); return 1; }
    printf("backend=%s api=%d arena_tris=%u\n", ol_backend_name(), ol_api_version(), ol_arena_mesh_tri_count());

    static ol_state st;
    int fails = 0;

    /* 1) Two identical runs must match every 60 ticks */
    ol_sim* a = make_match();
    ol_sim* b = make_match();
    for (uint32_t t = 0; t < TICKS; t += 60) {
        drive(a, &st, t, t + 60);
        drive(b, &st, t, t + 60);
        if (ol_state_hash(a) != ol_state_hash(b)) { printf("FAIL run divergence at tick %u\n", t + 60); fails++; break; }
    }
    uint64_t final_hash = ol_state_hash(a);
    {   /* hash trace: first 2 s, every 10 ticks, for comparing builds (native vs WASM) */
        ol_sim* tr = make_match();
        printf("TRACE");
        for (uint32_t t = 0; t < 240; t += 10) { drive(tr, &st, t, t + 10); printf(" %u:%04llx", t + 10, (unsigned long long)(ol_state_hash(tr) & 0xffff)); }
        printf("\n");
        ol_destroy(tr);
    }

    /* 2) Rollback: snapshot every 10 s, keep running, then restore each snapshot (in place and in a
     *    fresh instance) and re-simulate. Every replay must reach exactly the same final state. */
    ol_sim* c = make_match();
    enum { NSNAP = 9 };
    const uint32_t at[NSNAP] = {0, 200, 260, 300, 1200, 2400, 2700, 4800, 6000}; /* dense around kickoff touches */
    uint8_t* snaps[NSNAP] = {0}; size_t sizes[NSNAP] = {0};
    uint32_t t = 0;
    for (int k = 0; k < NSNAP; k++) {
        drive(c, &st, t, at[k]); t = at[k];
        sizes[k] = ol_snapshot(c, NULL, 0);
        snaps[k] = malloc(sizes[k]);
        ol_snapshot(c, snaps[k], sizes[k]);
    }
    drive(c, &st, t, TICKS);
    uint64_t h_end = ol_state_hash(c);
    if (h_end != final_hash) { printf("FAIL separate instance mismatch\n"); fails++; }
    for (int k = NSNAP - 1; k >= 0; k--) {
        if (ol_restore(c, snaps[k], sizes[k]) != 0) { printf("FAIL restore %d\n", k); fails++; continue; }
        drive(c, &st, at[k], TICKS);
        if (ol_state_hash(c) != h_end) { printf("FAIL in-place rollback from tick %u\n", at[k]); fails++; }
        ol_sim* fresh = ol_create(NULL);
        ol_restore(fresh, snaps[k], sizes[k]);
        drive(fresh, &st, at[k], TICKS);
        if (ol_state_hash(fresh) != h_end) { printf("FAIL fresh-instance rollback from tick %u\n", at[k]); fails++; }
        ol_destroy(fresh);
    }
    size_t n = sizes[0];
    for (int k = 0; k < NSNAP; k++) free(snaps[k]);
    printf("rollback: %d snapshots x (in-place + fresh) replayed to tick %d\n", NSNAP, TICKS);

    /* 3) Sanity: things actually moved and stayed inside the arena */
    ol_get_state(a, &st);
    float bx = st.ball.pos[0], by = st.ball.pos[1], bz = st.ball.pos[2];
    printf("tick=%llu ball=(%.1f, %.1f, %.1f) cars=%u pads=%u snapshot=%zu bytes\n",
           (unsigned long long)st.tick, bx, by, bz, st.n_cars, st.n_pads, n);
    for (uint32_t i = 0; i < st.n_cars; i++) {
        const float* p = st.cars[i].body.pos;
        printf("  car %u team %u pos=(%.1f, %.1f, %.1f) boost=%.1f\n", st.cars[i].id, st.cars[i].team, p[0], p[1], p[2], st.cars[i].boost);
        if (fabsf(p[0]) > 4200 || fabsf(p[1]) > 6100 || p[2] < -5 || p[2] > 2100) { printf("FAIL car out of arena\n"); fails++; }
    }
    if (fabsf(bx) > 4200 || fabsf(by) > 6100 || bz < 0 || bz > 2100) { printf("FAIL ball out of arena\n"); fails++; }

    if (bx == 0.f && by == 0.f) { printf("FAIL ball never touched (test does not cover car-ball contact)\n"); fails++; }
    ol_event ev[OL_MAX_EVENTS];
    uint32_t ne = ol_poll_events(a, ev, OL_MAX_EVENTS);
    printf("events=%u\n", ne);

    printf("FINAL_HASH=%016llx\n", (unsigned long long)final_hash);
    printf(fails ? "RESULT: FAIL (%d)\n" : "RESULT: PASS\n", fails);
    ol_destroy(a); ol_destroy(b); ol_destroy(c);
    return fails ? 1 : 0;
}

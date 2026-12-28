/* Golden replays: record a scripted match to an .olreplay file, or replay one and print its hash.
 *   golden record <out.olreplay> <ticks>   -> writes the replay, prints GOLDEN_HASH
 *   golden verify <in.olreplay> <hash>     -> replays it, exits 0 if the final hash matches
 * The same file is replayed by the WASM build (web/sim/test.ts) to prove cross-platform determinism.
 * Format: docs/replay-format.md */
#include "../interface/ol_sim.h"
#include "test_inputs.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct { uint32_t hitbox, team; } car_def;
static const car_def CARS[4] = {{OL_HITBOX_OCTANE, OL_TEAM_BLUE}, {OL_HITBOX_DOMINUS, OL_TEAM_BLUE},
                                {OL_HITBOX_OCTANE, OL_TEAM_ORANGE}, {OL_HITBOX_PLANK, OL_TEAM_ORANGE}};

static void put32(FILE* f, uint32_t v) { fwrite(&v, 4, 1, f); }

static int record(const char* path, uint32_t ticks) {
    FILE* f = fopen(path, "wb");
    if (!f) { perror(path); return 1; }
    fwrite("OLRP", 4, 1, f);
    put32(f, 1); put32(f, OL_API_VERSION); put32(f, OL_MODE_SOCCAR); put32(f, 42); put32(f, ticks); put32(f, 4);
    for (int i = 0; i < 4; i++) { put32(f, CARS[i].hitbox); put32(f, CARS[i].team); }
    ol_sim* s = make_match(); /* same cars, same order, kickoff seed 42 */
    static ol_state st;
    for (uint32_t t = 0; t < ticks; t++) {
        ol_get_state(s, &st);
        for (uint32_t i = 0; i < st.n_cars; i++) {
            ol_input in = test_input(t, &st, i);
            fwrite(&in, sizeof in, 1, f);
            ol_set_input(s, st.cars[i].id, &in);
        }
        ol_step(s, 1);
    }
    fclose(f);
    printf("GOLDEN_HASH=%016llx\n", (unsigned long long)ol_state_hash(s));
    ol_destroy(s);
    return 0;
}

static int verify(const char* path, const char* expect) {
    FILE* f = fopen(path, "rb");
    if (!f) { perror(path); return 1; }
    char magic[4]; uint32_t h[6];
    if (fread(magic, 4, 1, f) != 1 || memcmp(magic, "OLRP", 4) || fread(h, 4, 6, f) != 6) { printf("bad replay\n"); return 1; }
    uint32_t mode = h[2], ticks = h[4], ncars = h[5]; int32_t seed = (int32_t)h[3];
    ol_config cfg; ol_config_default(&cfg, mode);
    ol_sim* s = ol_create(&cfg);
    for (uint32_t i = 0; i < ncars; i++) { uint32_t cd[2]; fread(cd, 4, 2, f); ol_add_car(s, cd[0], cd[1]); }
    ol_reset_kickoff(s, seed);
    ol_input in;
    for (uint32_t t = 0; t < ticks; t++) {
        for (uint32_t i = 0; i < ncars; i++) { fread(&in, sizeof in, 1, f); ol_set_input(s, i + 1, &in); }
        ol_step(s, 1);
    }
    fclose(f);
    char got[17]; snprintf(got, sizeof got, "%016llx", (unsigned long long)ol_state_hash(s));
    printf("REPLAY_HASH=%s expected=%s %s\n", got, expect, strcmp(got, expect) ? "MISMATCH" : "OK");
    ol_destroy(s);
    return strcmp(got, expect) != 0;
}

int main(int argc, char** argv) {
    ol_init();
    if (argc == 4 && !strcmp(argv[1], "record")) return record(argv[2], (uint32_t)atoi(argv[3]));
    if (argc == 4 && !strcmp(argv[1], "verify")) return verify(argv[2], argv[3]);
    fprintf(stderr, "usage: golden record <out> <ticks> | golden verify <in> <hash>\n");
    return 2;
}

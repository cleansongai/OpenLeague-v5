#!/usr/bin/env bash
# Build and run every sim test. Needs WASI_SDK_PATH for the WASM half; skips it otherwise.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

sim/build.sh native
./build/native/determinism | tee /tmp/ol_native.txt
GOLD_HASH=$(node -e 'console.log(require("./sim/tests/golden/golden.json")[0].hash)')
./build/native/golden verify sim/tests/golden/kickoff_2v2_20s.olreplay "$GOLD_HASH"
./build/native/creative | tee /tmp/ol_creative_native.txt
./build/native/movers | tee /tmp/ol_movers_native.txt
./build/native/balls | tee /tmp/ol_balls_native.txt

if [ -z "${WASI_SDK_PATH:-}" ]; then
  echo "WASI_SDK_PATH not set: skipping WASM build and cross-platform checks"
  exit 0
fi
sim/build.sh wasm
node --experimental-strip-types --no-warnings web/sim/test.ts build/wasm/openleague_sim.wasm
node --no-warnings sim/tests/run_wasi.mjs build/wasm/determinism_wasm.wasm | tee /tmp/ol_wasm.txt
node --no-warnings sim/tests/run_wasi.mjs build/wasm/creative_wasm.wasm | tee /tmp/ol_creative_wasm.txt
node --no-warnings sim/tests/run_wasi.mjs build/wasm/movers_wasm.wasm | tee /tmp/ol_movers_wasm.txt
node --no-warnings sim/tests/run_wasi.mjs build/wasm/balls_wasm.wasm | tee /tmp/ol_balls_wasm.txt
node --experimental-strip-types --no-warnings web/sim/bots_test.ts build/wasm/openleague_sim.wasm
(cd web && [ -d node_modules ] || npm install --silent) && node --experimental-strip-types --no-warnings web/sim/script_test.ts
node --experimental-strip-types --no-warnings web/sim/maps_test.ts build/wasm/openleague_sim.wasm
node --experimental-strip-types --no-warnings web/sim/rounds_test.ts build/wasm/openleague_sim.wasm
node --experimental-strip-types --no-warnings web/sim/build_test.ts build/wasm/openleague_sim.wasm
node --experimental-strip-types --no-warnings web/sim/stadium_test.ts build/wasm/openleague_sim.wasm
node --experimental-strip-types --no-warnings web/sim/mirror_test.ts
node --experimental-strip-types --no-warnings web/sim/motion_test.ts build/wasm/openleague_sim.wasm
node --experimental-strip-types --no-warnings web/sim/knockout_test.ts build/wasm/openleague_sim.wasm
node --experimental-strip-types --no-warnings web/sim/bullet_test.ts build/wasm/openleague_sim.wasm
(cd web && node build.mjs) && node --experimental-strip-types --no-warnings mcp/test.ts

N=$(grep FINAL_HASH /tmp/ol_native.txt); W=$(grep FINAL_HASH /tmp/ol_wasm.txt)
if [ "$N" != "$W" ]; then echo "FAIL: native ($N) and WASM ($W) diverge"; exit 1; fi
echo "native == wasm: $N"
CN=$(grep CREATIVE_HASH /tmp/ol_creative_native.txt); CW=$(grep CREATIVE_HASH /tmp/ol_creative_wasm.txt)
if [ "$CN" != "$CW" ]; then echo "FAIL: creative native ($CN) and WASM ($CW) diverge"; exit 1; fi
echo "creative native == wasm: $CN"
MN=$(grep MOVERS_HASH /tmp/ol_movers_native.txt); MW=$(grep MOVERS_HASH /tmp/ol_movers_wasm.txt)
if [ "$MN" != "$MW" ]; then echo "FAIL: movers native ($MN) and WASM ($MW) diverge"; exit 1; fi
echo "movers native == wasm: $MN"
BN=$(grep BALLS_HASH /tmp/ol_balls_native.txt); BW=$(grep BALLS_HASH /tmp/ol_balls_wasm.txt)
if [ "$BN" != "$BW" ]; then echo "FAIL: balls native ($BN) and WASM ($BW) diverge"; exit 1; fi
echo "balls native == wasm: $BN"

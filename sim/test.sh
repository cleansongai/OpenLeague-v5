#!/usr/bin/env bash
# Build and run every sim test. Needs WASI_SDK_PATH for the WASM half; skips it otherwise.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

sim/build.sh native
./build/native/determinism | tee /tmp/ol_native.txt
GOLD_HASH=$(node -e 'console.log(require("./sim/tests/golden/golden.json")[0].hash)')
./build/native/golden verify sim/tests/golden/kickoff_2v2_20s.olreplay "$GOLD_HASH"

if [ -z "${WASI_SDK_PATH:-}" ]; then
  echo "WASI_SDK_PATH not set: skipping WASM build and cross-platform checks"
  exit 0
fi
sim/build.sh wasm
node --experimental-strip-types --no-warnings web/sim/test.ts build/wasm/openleague_sim.wasm
node --no-warnings sim/tests/run_wasi.mjs build/wasm/determinism_wasm.wasm | tee /tmp/ol_wasm.txt

N=$(grep FINAL_HASH /tmp/ol_native.txt); W=$(grep FINAL_HASH /tmp/ol_wasm.txt)
if [ "$N" != "$W" ]; then echo "FAIL: native ($N) and WASM ($W) diverge"; exit 1; fi
echo "native == wasm: $N"

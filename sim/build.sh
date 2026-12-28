#!/usr/bin/env bash
# Build the OpenLeague sim (RocketSim backend).
#   sim/build.sh native        -> build/native/determinism
#   sim/build.sh wasm          -> build/wasm/openleague_sim.wasm (+ determinism_wasm.wasm)
#   sim/build.sh all
# WASM needs the WASI SDK (https://github.com/WebAssembly/wasi-sdk/releases); set WASI_SDK_PATH.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
BUILD="$ROOT/build"
TARGET="${1:-all}"
JOBS="${JOBS:-$(nproc 2>/dev/null || echo 2)}"

# 1) Copy pristine upstream RocketSim and apply OpenLeague patches (upstream submodule stays untouched)
prepare() {
  local dst="$1/rocketsim-src"
  rm -rf "$dst" && mkdir -p "$dst"
  cp -r "$HERE/rocketsim/upstream/src" "$HERE/rocketsim/upstream/libsrc" "$dst/"
  for p in "$HERE"/rocketsim/patches/*.patch; do
    (cd "$dst" && patch -p1 --quiet --forward < "$p")
  done
}

build_native() {
  local out="$BUILD/native"; mkdir -p "$out"; prepare "$out"
  cmake -S "$HERE" -B "$out" -DCMAKE_BUILD_TYPE=Release >/dev/null
  cmake --build "$out" -j "$JOBS"
}

build_wasm() {
  local sdk="${WASI_SDK_PATH:?Set WASI_SDK_PATH to your wasi-sdk install}"
  local out="$BUILD/wasm"; mkdir -p "$out"; prepare "$out"
  cmake -S "$HERE" -B "$out" -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_TOOLCHAIN_FILE="$sdk/share/cmake/wasi-sdk.cmake" -DWASI_SDK_PREFIX="$sdk" \
    -DCMAKE_CXX_FLAGS="-fno-exceptions -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_PROCESS_CLOCKS" \
    -DCMAKE_C_FLAGS="-D_WASI_EMULATED_PROCESS_CLOCKS" \
    -DCMAKE_EXE_LINKER_FLAGS="-lwasi-emulated-signal -lwasi-emulated-process-clocks" >/dev/null
  cmake --build "$out" -j "$JOBS"
}

case "$TARGET" in
  native) build_native ;;
  wasm)   build_wasm ;;
  all)    build_native; build_wasm ;;
  *) echo "usage: $0 [native|wasm|all]"; exit 2 ;;
esac

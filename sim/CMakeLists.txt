cmake_minimum_required(VERSION 3.16)
project(openleague_sim CXX C)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

# RocketSim sources with OpenLeague patches applied (see rocketsim/patches/, prepared by build.sh)
set(RS_SRC "${CMAKE_BINARY_DIR}/rocketsim-src" CACHE PATH "Patched RocketSim source tree")
if(NOT EXISTS "${RS_SRC}/src/RocketSim.h")
  message(FATAL_ERROR "Patched RocketSim not found at ${RS_SRC}. Run sim/build.sh.")
endif()

file(GLOB_RECURSE RS_FILES "${RS_SRC}/src/*.cpp")
file(GLOB_RECURSE BULLET_FILES "${RS_SRC}/libsrc/bullet3-3.24/*.cpp")

# Portable float math (musl, MIT). glibc, macOS and WASI each implement sinf/cosf/... differently in the
# last bits, which breaks cross-platform determinism. Linking these first makes every build use the same code.
set(MUSL_MATH_DIR "${CMAKE_CURRENT_SOURCE_DIR}/third_party/musl-math")
file(GLOB MUSL_MATH_SRC "${MUSL_MATH_DIR}/src/*.c")
set(OL_MATH_FUNCS sinf cosf asinf acosf atanf atan2f powf)
set(OL_NO_MATH_BUILTINS "")
foreach(f ${OL_MATH_FUNCS})
  list(APPEND OL_NO_MATH_BUILTINS "-fno-builtin-${f}")
endforeach()
# Internal musl helpers get an ol_ prefix so they can never clash with the platform libc's copies
set(MUSL_RENAMES __sindf __cosdf __rem_pio2f __rem_pio2_large __math_oflowf __math_uflowf __math_xflowf
    __math_invalidf __math_divzerof __powf_log2_data __exp2f_data)
set(MUSL_DEFS "hidden=__attribute__((__visibility__(\"hidden\")))")
foreach(sym ${MUSL_RENAMES})
  list(APPEND MUSL_DEFS "${sym}=ol_musl${sym}")
endforeach()
set_source_files_properties(${MUSL_MATH_SRC} PROPERTIES
  COMPILE_DEFINITIONS "${MUSL_DEFS}"
  COMPILE_OPTIONS "-fno-builtin;-w")

add_library(ol_sim STATIC
  ${MUSL_MATH_SRC}
  ${RS_FILES} ${BULLET_FILES}
  rocketsim/arena_gen.cpp
  rocketsim/ol_rocketsim.cpp)
target_include_directories(ol_sim PUBLIC interface PRIVATE "${RS_SRC}/src" "${MUSL_MATH_DIR}/include")
# OL_SCALAR_ONLY: no SSE/NEON in Bullet, so native matches the scalar WASM build bit for bit
target_compile_definitions(ol_sim PRIVATE RS_DONT_LOG OL_SCALAR_ONLY)

# Deterministic floating point: no fast-math, no FMA contraction (keeps native and WASM results identical)
if(CMAKE_CXX_COMPILER_ID MATCHES "Clang|GNU")
  target_compile_options(ol_sim PRIVATE -ffp-contract=off -fno-fast-math ${OL_NO_MATH_BUILTINS})
  if(CMAKE_CXX_COMPILER_ID STREQUAL "GNU")
    # GCC merges sinf+cosf of the same angle into sincosf(), which would bypass the portable math
    target_compile_options(ol_sim PRIVATE -fno-builtin-sincosf -fno-builtin-sincos)
  endif()
endif()

if(CMAKE_SYSTEM_NAME STREQUAL "WASI")
  # Reactor module: exports the ol_* functions, no main()
  add_executable(openleague_sim_wasm rocketsim/wasm_entry.c)
  target_link_libraries(openleague_sim_wasm PRIVATE ol_sim)
  set_target_properties(openleague_sim_wasm PROPERTIES OUTPUT_NAME "openleague_sim" SUFFIX ".wasm")
  target_link_options(openleague_sim_wasm PRIVATE -mexec-model=reactor -Wl,--export-dynamic
    -Wl,--whole-archive $<TARGET_FILE:ol_sim> -Wl,--no-whole-archive
    -Wl,-z,stack-size=1048576 -Wl,--initial-memory=33554432 -Wl,--max-memory=268435456 -Wl,--export=malloc -Wl,--export=free
    -Wl,--strip-all)
  # Same test, built as a WASI command so Node can run it and compare hashes with native
  add_executable(creative_wasm tests/creative.c)
  target_link_libraries(creative_wasm PRIVATE ol_sim m)
  set_target_properties(creative_wasm PROPERTIES SUFFIX ".wasm")
  target_link_options(creative_wasm PRIVATE -Wl,-z,stack-size=1048576 -Wl,--initial-memory=33554432 -Wl,--max-memory=268435456)
  add_executable(balls_wasm tests/balls.c)
  target_link_libraries(balls_wasm PRIVATE ol_sim m)
  set_target_properties(balls_wasm PROPERTIES SUFFIX ".wasm")
  target_link_options(balls_wasm PRIVATE -Wl,-z,stack-size=1048576 -Wl,--initial-memory=33554432 -Wl,--max-memory=268435456)
  add_executable(movers_wasm tests/movers.c)
  target_link_libraries(movers_wasm PRIVATE ol_sim m)
  set_target_properties(movers_wasm PROPERTIES SUFFIX ".wasm")
  target_link_options(movers_wasm PRIVATE -Wl,-z,stack-size=1048576 -Wl,--initial-memory=33554432 -Wl,--max-memory=268435456)
  add_executable(determinism_wasm tests/determinism.c)
  target_link_libraries(determinism_wasm PRIVATE ol_sim m)
  set_target_properties(determinism_wasm PROPERTIES SUFFIX ".wasm")
  target_link_options(determinism_wasm PRIVATE -Wl,-z,stack-size=1048576 -Wl,--initial-memory=33554432 -Wl,--max-memory=268435456)
else()
  target_compile_options(ol_sim PRIVATE -fPIC)
  add_executable(determinism tests/determinism.c)
  target_link_libraries(determinism PRIVATE ol_sim m)
  add_executable(golden tests/golden.c)
  target_link_libraries(golden PRIVATE ol_sim m)
  add_executable(creative tests/creative.c)
  target_link_libraries(creative PRIVATE ol_sim m)
  add_executable(balls tests/balls.c)
  target_link_libraries(balls PRIVATE ol_sim m)
  add_executable(movers tests/movers.c)
  target_link_libraries(movers PRIVATE ol_sim m)
  enable_testing()
  add_test(NAME determinism COMMAND determinism)
endif()

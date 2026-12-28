# Third-party notices

| Component | License | Notes |
|---|---|---|
| [RocketSim](https://github.com/ZealanL/RocketSim) | MIT, Copyright (c) 2022 ZealanL | Vendored as `sim/rocketsim` (submodule). Its LICENSE file must ship with every build that includes it, and it is listed on the in-game About/Credits screen. |
| Bullet Physics (used by RocketSim) | zlib | Notice is kept in the submodule. |
| musl libc math functions (`sim/third_party/musl-math`, taken from wasi-libc) | MIT, see `sim/third_party/musl-math/COPYRIGHT` | Portable `sinf`/`cosf`/`asinf`/`acosf`/`atan2f`/`powf`, so every platform gets bit-identical physics. `libm.h` trimmed. |

| three.js (browser, from jsdelivr) | MIT | Rendering. |
| fflate (browser, from jsdelivr) | MIT | `.olmod` zip files. |
| fengari / fengari-web (browser, from jsdelivr) | MIT | Lua VM for sandboxed game modes. |

MIT and zlib are compatible with OpenLeague's GPL-3.0. Builds that include them are distributed under GPL-3.0, with these notices kept.

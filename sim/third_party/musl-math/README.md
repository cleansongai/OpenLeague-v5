# musl math (vendored)

Float math functions from musl libc (MIT, see `COPYRIGHT`), taken from [wasi-libc](https://github.com/WebAssembly/wasi-libc) (`libc-top-half/musl`; revision in `SOURCE_REV`).
Linked ahead of the platform libm so native and WASM builds compute identical results. Changes: `include/libm.h` trimmed to the helpers these files need; `src/ol_sincosf.c` added.

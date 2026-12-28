# web/

Browser client (v1). Plain ES modules compiled from TypeScript (no bundler); three.js from jsdelivr.

```bash
cd web && npm install
node build.mjs                 # -> web/dist (index.html, src/*.js, sim/*.js, openleague_sim.wasm)
python3 -m http.server -d dist # then open http://localhost:8000
python3 test_browser.py        # headless Chrome: loads, drives with real keys, screenshots in test-shots/
```

| File | What |
|---|---|
| `sim/openleague-sim.ts` | TypeScript bindings for the WASM sim (also used by Node tests) |
| `src/main.ts` | boot + loading progress |
| `src/game.ts` | 120 Hz fixed-step loop, freeplay rules, rewind, ball prediction, bot |
| `src/render.ts` | arena, car, ball, pads (original art) |
| `src/camera.ts` | ball cam / car cam |
| `src/input.ts` | keyboard, mouse, gamepad bindings |
| `src/hud.ts` | boost meter, speed, score, toasts |

In the browser console, `openleague.sim` and `openleague.game` give direct access for tinkering.

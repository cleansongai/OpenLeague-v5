// Node test for the WASM sim bindings:
//   node --experimental-strip-types web/sim/test.ts build/wasm/openleague_sim.wasm
// 1) API smoke test  2) golden replay recorded by the native build must reproduce the same hash
// 3) snapshot/restore through the JS API is bit-exact  4) throughput
import { readFile } from 'node:fs/promises';
import { OpenLeagueSim, Hitbox, Team } from './openleague-sim.ts';

const wasmPath = process.argv[2] ?? 'build/wasm/openleague_sim.wasm';
const goldenDir = new URL('../../sim/tests/golden/', import.meta.url);
let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };

const sim = await OpenLeagueSim.load(await readFile(wasmPath));
check(sim.backend === 'rocketsim', `backend = ${sim.backend}, api v${sim.apiVersion}`);

// 1) smoke
{
  const cfg = sim.defaultConfig();
  check(Math.abs(cfg.gravityZ + 650) < 1e-3 && Math.abs(cfg.ballRadius - 91.25) < 1e-3, `default config (gravity ${cfg.gravityZ}, ball radius ${cfg.ballRadius})`);
  const arena = sim.createArena();
  const id = arena.addCar(Hitbox.Octane, Team.Blue);
  arena.resetKickoff(1);
  for (let t = 0; t < 240; t++) { arena.setInput(id, { throttle: 1, boost: true }); arena.step(); }
  const s = arena.getState();
  check(s.tick === 240n && s.cars.length === 1 && s.padActive.length === 34, `state: tick ${s.tick}, ${s.cars.length} car, ${s.padActive.length} pads`);
  const v = s.cars[0].body.vel; const speed = Math.hypot(v[0], v[1], v[2]);
  check(speed > 1500 && s.cars[0].boost < 100, `car accelerates with boost (speed ${speed.toFixed(0)} uu/s, boost ${s.cars[0].boost.toFixed(1)})`);
  const pads = arena.pads(), hb = sim.hitbox(Hitbox.Octane);
  check(pads.length === 34 && pads.filter(p => p.big).length === 6, `pads: ${pads.length} (${pads.filter(p => p.big).length} big)`);
  check(Math.abs(hb.size[0] - 120.5) < 0.1 && hb.backWheel.radius > hb.frontWheel.radius, `octane hitbox ${hb.size.map(n => n.toFixed(1)).join(' x ')}`);
  check(sim.arenaMesh().length / 9 > 100, `arena mesh: ${sim.arenaMesh().length / 9} triangles`);
  arena.destroy();
}

// 2) golden replay (recorded natively by sim/tests/golden.c)
const golden = JSON.parse(await readFile(new URL('golden.json', goldenDir), 'utf8')) as { file: string; hash: string; ticks: number }[];
for (const g of golden) {
  const bytes = new Uint8Array(await readFile(new URL(g.file, goldenDir)));
  const dv = new DataView(bytes.buffer, bytes.byteOffset);
  const mode = dv.getUint32(12, true), seed = dv.getInt32(16, true), ticks = dv.getUint32(20, true), n = dv.getUint32(24, true);
  const arena = sim.createArena({ mode });
  for (let i = 0; i < n; i++) arena.addCar(dv.getUint32(28 + i * 8, true), dv.getUint32(32 + i * 8, true));
  arena.resetKickoff(seed);
  let o = 28 + n * 8;
  const t0 = performance.now();
  for (let t = 0; t < ticks; t++) {
    for (let i = 0; i < n; i++, o += 24) arena.setInputRaw(i + 1, bytes.subarray(o, o + 24));
    arena.step();
  }
  const ms = performance.now() - t0;
  const got = arena.hash().toString(16).padStart(16, '0');
  check(got === g.hash, `golden ${g.file}: WASM ${got} vs native ${g.hash} (${ticks} ticks, ${(ticks / ms * 1000 / 120).toFixed(0)}x realtime)`);
  arena.destroy();
}

// 3) snapshot/restore via JS
{
  const arena = sim.createArena();
  arena.addCar(Hitbox.Octane, Team.Blue); arena.addCar(Hitbox.Octane, Team.Orange);
  arena.resetKickoff(7);
  const drive = (from: number, to: number) => {
    for (let t = from; t < to; t++) {
      arena.setInput(1, { throttle: 1, steer: (t % 240) < 120 ? 0.3 : -0.3, boost: t % 3 === 0, jump: t % 200 < 8 });
      arena.setInput(2, { throttle: 1, steer: (t % 180) < 90 ? -0.5 : 0.5, boost: t % 2 === 0 });
      arena.step();
    }
  };
  drive(0, 600);
  const snap = arena.snapshot();
  drive(600, 1800);
  const h1 = arena.hash();
  arena.restore(snap);
  drive(600, 1800);
  check(arena.hash() === h1, `JS snapshot (${snap.length} bytes) + restore replays bit-exactly`);
  arena.destroy();
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);

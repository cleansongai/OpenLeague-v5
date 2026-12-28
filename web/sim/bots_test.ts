// Headless bot tournament: node --experimental-strip-types web/sim/bots_test.ts [wasm]
// Checks: bots score, harder bots beat easier ones, bots land on their wheels, all deterministic.
import { readFile } from 'node:fs/promises';
import { OpenLeagueSim, EventType, Hitbox, type Arena } from './openleague-sim.ts';
import { Bot, predictBall, type Difficulty, type BallPath } from '../src/bots.ts';
import { shootingDrills } from './drills.ts';

const sim = await OpenLeagueSim.load(await readFile(process.argv[2] ?? 'build/wasm/openleague_sim.wasm'));
let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };

function match(blue: Difficulty[], orange: Difficulty[], seconds: number, seed: number) {
  const arena = sim.createArena();
  const predictor = sim.createArena();
  const bots: Bot[] = [];
  blue.forEach((d) => bots.push(new Bot(arena.addCar(Hitbox.Octane, 0), 0, d, seed)));
  orange.forEach((d) => bots.push(new Bot(arena.addCar(Hitbox.Octane, 1), 1, d, seed)));
  arena.resetKickoff(seed);
  const score = [0, 0];
  let path: BallPath | null = null, resetIn = -1, kickoffs = 1, airborneTicks = 0, upsideDownLandings = 0, maxStill = 0;
  const still = new Map<number, number>();
  for (let t = 0; t < seconds * 120; t++) {
    const s = arena.getState();
    if (!path || t % 6 === 0) path = predictBall(predictor, s.ball);
    for (const b of bots) arena.setInput(b.id, b.act(s, path));
    arena.step(1);
    const after = arena.getState();
    for (const c of after.cars) {
      const prev = s.cars.find((x) => x.id === c.id)!;
      if (!c.onGround) airborneTicks++;
      if (!prev.onGround && c.onGround && c.body.rot[8] < -0.5) upsideDownLandings++;
      const v = Math.hypot(...c.body.vel); const n = v < 60 ? (still.get(c.id) ?? 0) + 1 : 0;
      still.set(c.id, n); if (resetIn < 0) maxStill = Math.max(maxStill, n);
    }
    for (const e of arena.pollEvents()) if (e.type === EventType.Goal && resetIn < 0) { score[e.a]++; resetIn = 240; }
    if (resetIn > 0 && --resetIn === 0) { arena.resetKickoff(seed + kickoffs++); bots.forEach((b) => b.reset()); path = null; resetIn = -1; }
  }
  const hash = arena.hash();
  arena.destroy(); predictor.destroy();
  return { score, hash, airborneTicks, upsideDownLandings, kickoffs, maxStill };
}

const t0 = performance.now();
// Skill: 24 fixed shooting drills each (stable, unlike short matches whose results swing on deflections)
const drill: Record<string, number> = {};
for (const d of ['rookie', 'pro', 'allstar'] as Difficulty[]) {
  const r = shootingDrills(sim, d, 24);
  drill[d] = r.goals;
  console.log(`     ${d.padEnd(8)} drills: ${r.goals}/24 goals, ${r.own} own goals`);
}
check(drill.pro >= 14 && drill.allstar >= 14, `Pro and All-Star finish most drills (${drill.pro}, ${drill.allstar} of 24)`);
check(drill.rookie < drill.pro && drill.rookie < drill.allstar, 'Rookie is clearly weaker');
// Head to head over 6 games: All-Star must outscore Rookie overall
let gf = 0, ga = 0;
for (let g = 0; g < 6; g++) {
  const flip = g % 2 === 1;
  const r = match(flip ? ['rookie'] : ['allstar'], flip ? ['allstar'] : ['rookie'], 90, 11 + g);
  gf += flip ? r.score[1] : r.score[0]; ga += flip ? r.score[0] : r.score[1];
}
check(gf > ga, `All-Star beats Rookie head to head (goals ${gf}-${ga} over 6 games)`);

const team = match(['allstar', 'pro', 'pro'], ['pro', 'allstar', 'pro'], 120, 5);
check(team.score[0] + team.score[1] > 0, `3v3 bots score goals (${team.score[0]}-${team.score[1]}, ${team.kickoffs} kickoffs)`);
check(team.upsideDownLandings <= 2, `bots land on their wheels (${team.upsideDownLandings} roof landings, ${(team.airborneTicks / 120).toFixed(0)} car-seconds airborne)`);
check(team.maxStill < 120 * 4, `no bot stays stuck (longest stop ${(team.maxStill / 120).toFixed(1)} s)`);
const again = match(['allstar', 'pro', 'pro'], ['pro', 'allstar', 'pro'], 120, 5);
check(again.hash === team.hash, 'bot matches are deterministic');
console.log(`(${((performance.now() - t0) / 1000).toFixed(1)} s)`);
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);

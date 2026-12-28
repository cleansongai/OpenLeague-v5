// Shooting drills: fixed scenarios, empty net, count goals scored within the time limit.
// Used by the bot test to rank difficulties without the chaos of full matches.
import type { OpenLeagueSim } from './openleague-sim.ts';
import { EventType, Hitbox } from './openleague-sim.ts';
import { Bot, predictBall, type Difficulty, type BallPath } from '../src/bots.ts';

export function shootingDrills(sim: OpenLeagueSim, difficulty: Difficulty, count = 16, seconds = 8) {
  let goals = 0, own = 0;
  for (let i = 0; i < count; i++) {
    // Deterministic pseudo-random layout from the drill index
    const r = (k: number) => { const x = Math.sin((i + 1) * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
    const arena = sim.createArena(), pred = sim.createArena();
    const id = arena.addCar(Hitbox.Octane, 0);
    const bot = new Bot(id, 0, difficulty, i);
    const s0 = arena.getState();
    const bx = (r(1) - 0.5) * 5000, by = (r(2) - 0.2) * 4500, yaw = r(3) * Math.PI * 2;
    arena.setBall({ ...s0.ball, pos: [bx, by, 93 + r(4) * 500], vel: [(r(5) - 0.5) * 900, (r(6) - 0.5) * 900, 0.01], angVel: [0, 0, 0] });
    const c = s0.cars[0];
    const cx = Math.max(-3600, Math.min(3600, bx + (r(7) - 0.5) * 3000)), cy = Math.max(-4600, Math.min(4600, by - 1500 - r(8) * 1500));
    arena.setCar({ ...c, boost: 50, body: { pos: [cx, cy, 17], vel: [0, 0, 0], angVel: [0, 0, 0],
      rot: [Math.cos(yaw), Math.sin(yaw), 0, -Math.sin(yaw), Math.cos(yaw), 0, 0, 0, 1] } });
    let path: BallPath | null = null;
    outer: for (let t = 0; t < seconds * 120; t++) {
      const s = arena.getState();
      if (!path || t % 6 === 0) path = predictBall(pred, s.ball);
      arena.setInput(id, bot.act(s, path));
      arena.step(1);
      for (const e of arena.pollEvents()) if (e.type === EventType.Goal) { if (e.a === 0) goals++; else own++; break outer; }
    }
    arena.destroy(); pred.destroy();
  }
  return { goals, own, count };
}

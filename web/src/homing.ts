// The seeker ball: after a car touches it, it curves towards the goal that team scores in, faster with every touch.
// Miss, and it comes back off the wall looking for the other goal. Pure maths, also used to predict its path.
import type { Body, CarState, Input } from '../sim/openleague-sim.ts';

export type GoalOf = (team: number, pos: number[]) => number[] | null;
const len = (v: number[]) => Math.hypot(v[0], v[1], v[2]), DT = 1 / 120;

export class Homing {
  /** The team it's working for, or -1 before anyone has touched it. */
  team = -1; hits = 0; private last: number[] | null = null; private cool = 0;
  reset() { this.team = -1; this.hits = 0; this.last = null; this.cool = 0; }
  get speed() { return Math.min(4600, 1300 + this.hits * 170); }
  /** Turn a ball for `ticks` ticks; returns its new velocity. */
  steer(b: { pos: number[]; vel: number[] }, goal: number[], ticks = 1): [number, number, number] {
    const to = [0, 1, 2].map((k) => goal[k] - b.pos[k]), d = len(to) || 1, sp = len(b.vel) || 1, turn = (1.5 + this.speed / 2600) * DT * ticks, dir = [0, 1, 2].map((k) => b.vel[k] / sp + (to[k] / d) * turn), l = len(dir) || 1, next = sp + Math.max(-14 * ticks, Math.min(14 * ticks, this.speed - sp));
    return [0, 1, 2].map((k) => (dir[k] / l) * next + (k === 2 ? 650 * DT * ticks * 0.85 : 0)) as [number, number, number]; // mostly weightless
  }
  /** Once per tick, after the sim. Returns a new velocity, or null to leave it alone. */
  tick(b: Body, radius: number, cars: CarState[], goal: GoalOf): [number, number, number] | null {
    if (this.cool > 0) this.cool--;
    const v = b.vel as number[], jolt = this.last ? len([v[0] - this.last[0], v[1] - this.last[1], v[2] - this.last[2]]) : 0;
    if (this.last === null || jolt > 90) {
      let near: CarState | null = null, best = radius + 125; for (const c of cars) if (!c.isDemoed) { const d = len([c.body.pos[0] - b.pos[0], c.body.pos[1] - b.pos[1], c.body.pos[2] - b.pos[2]]); if (d < best) { best = d; near = c; } }
      if (near && this.last && !this.cool) { this.team = near.team; this.hits++; this.cool = 12; }
      else if (!near && this.team >= 0 && this.last && !this.cool) { // off a wall behind the goal it was after: now it wants the other one
        const g = goal(this.team, b.pos); if (g) { const to = [g[0] - b.pos[0], g[1] - b.pos[1]], d = Math.hypot(to[0], to[1]) || 1; if (d < 2600 && (this.last[0] * to[0] + this.last[1] * to[1]) / d > 200 && (v[0] * to[0] + v[1] * to[1]) / d < 0) { this.team = 1 - this.team; this.cool = 30; } }
      }
    }
    const g = this.team < 0 ? null : goal(this.team, b.pos); if (!g) { this.last = [...v]; return null; }
    const out = this.steer(b, g); this.last = [...out]; return out;
  }
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)), clamp = (v: number) => Math.max(-1, Math.min(1, v));
/** How a bot plays the seeker ball: wait in front of its goal, meet the ball on the way in, hit it back. Null = play normally
 *  (blue takes the kickoff while orange stays home). */
export function guard(me: CarState, ball: Body, team: number, path: { step: number; pos: number[][] } | null): Input | null {
  if (!path || (team < 0 && me.team === 0)) return null; const own = me.team === 0 ? -1 : 1, [x, y] = me.body.pos, f = me.body.rot, v = me.body.vel, sp = v[0] * f[0] + v[1] * f[1];
  if (!me.onGround) return { roll: clamp(f[5] * -2), pitch: clamp(-f[2] * 2), throttle: 1, jump: v[2] > 60 }; // finish the jump, land level
  const go = (tx: number, ty: number, speed: number): Input => { const e = wrap(Math.atan2(ty - y, tx - x) - Math.atan2(f[1], f[0])); return { throttle: clamp(((Math.abs(e) > 1.2 ? Math.min(speed, 500) : speed) - sp) / 150), steer: clamp(e * 3), handbrake: Math.abs(e) > 1.5 && sp > 350, boost: speed > 1450 && Math.abs(e) < 0.2 && sp < speed - 100 }; };
  let hx = Math.max(-600, Math.min(600, ball.pos[0] * 0.2));
  if (team >= 0 && team !== me.team) { // coming for us: where does it cross our line, and when?
    const i = path.pos.findIndex((p) => p[1] * own > 4250), p = path.pos[i], t = (i * path.step) / 120;
    if (i >= 0) {
      hx = Math.max(-850, Math.min(850, p[0])); const gap = y * own - 4250, reach = Math.hypot(p[0] - x, gap); // step out and meet it
      if (t < 0.2 + reach / 1000 && gap > -100) { const input = go(p[0], own * 4000, 2300); return p[2] > 185 && t < 0.12 + p[2] / 1500 ? { ...input, jump: true } : input; }
    }
  }
  const hy = own * 4700, d = Math.hypot(hx - x, hy - y); // back to the goal, then turn to face the ball
  if (d > 260) return go(hx, hy, Math.min(2250, 180 + d * 1.25)); const e = wrap(Math.atan2(-own * 4000, ball.pos[0] * 0.3 - x) - Math.atan2(f[1], f[0]));
  return Math.abs(e) > 0.35 ? { throttle: 0.5, steer: clamp(e * 3), handbrake: Math.abs(e) > 1.4 } : { throttle: clamp(-sp / 200) };
}

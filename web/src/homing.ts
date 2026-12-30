// The seeker ball: after a car touches it, it curves towards the goal that team scores in, faster with every touch.
// Miss, and it comes back off the wall looking for the other goal. Pure maths, also used to predict its path.
import type { Arena, Body, CarState, Input } from '../sim/openleague-sim.ts';

export type GoalOf = (team: number, pos: number[]) => number[] | null;
const len = (v: number[]) => Math.hypot(v[0], v[1], v[2]), DT = 1 / 120;

export class Homing {
  /** The team it's working for, or -1 before anyone has touched it. */
  team = -1; hits = 0; private last: number[] | null = null; private cool = 0;
  reset() { this.team = -1; this.hits = 0; this.last = null; this.cool = 0; }
  clone() { const c = new Homing(); c.team = this.team; c.hits = this.hits; c.last = this.last && [...this.last]; c.cool = this.cool; return c; }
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

/** The other kind of seeker: it hunts players. It goes after someone on the other team from whoever hit it last. Drive
 *  into it and it turns on them; get caught and it throws your car, takes a breath, and stays after your team. */
export class Hunter {
  /** The team that hit it back last, or -1 before that. */
  team = -1; hits = 0; prey: number | null = null; private rest = 0; private cool = 0; private last: number[] | null = null; private was = new Map<number, number[]>(); private idle = 0;
  /** Starts by itself, without waiting for a first touch (balls placed on a map). */
  readonly eager: boolean;
  constructor(eager = false) { this.eager = eager; }
  reset() { this.team = -1; this.hits = 0; this.prey = null; this.rest = 0; this.cool = 0; this.last = null; this.idle = 0; this.was.clear(); }
  get speed() { return Math.min(3200, 1050 + this.hits * 110); }
  /** Bend the ball towards a point; returns its new velocity. */
  steer(b: { pos: number[]; vel: number[] }, at: number[], ticks = 1): [number, number, number] {
    const to = [0, 1, 2].map((k) => at[k] - b.pos[k]), d = len(to) || 1, sp = len(b.vel), turn = (1.9 + this.speed / 3000) * DT * ticks, dir = [0, 1, 2].map((k) => (sp > 1 ? b.vel[k] / sp : 0) + (to[k] / d) * turn), l = len(dir) || 1, next = sp + Math.max(-12 * ticks, Math.min(12 * ticks, this.speed - sp));
    return [0, 1, 2].map((k) => (dir[k] / l) * next + (k === 2 ? 650 * DT * ticks * 0.8 : 0)) as [number, number, number];
  }
  /** Where the hunted car will be `ticks` from now, for predicting the ball's path. Null while it isn't hunting. */
  aim(cars: CarState[], ticks = 0): number[] | null { const c = this.rest > ticks ? null : cars.find((q) => q.id === this.prey); return c ? [0, 1, 2].map((k) => c.body.pos[k] + (k < 2 ? c.body.vel[k] * Math.min(1, ticks / 120) : 0)) : null; }
  /** Once per tick, after the sim. `caught`: this car was run down. `marked`: the hunt just moved to this car. */
  tick(b: Body, radius: number, cars: CarState[]): { vel: [number, number, number] | null; caught: number | null; marked: number | null } {
    if (this.cool > 0) this.cool--; if (this.rest > 0) this.rest--;
    const v = b.vel as number[], out = { vel: null as [number, number, number] | null, caught: null as number | null, marked: null as number | null }, alive = cars.filter((c) => !c.isDemoed);
    if (this.last && !this.cool && len([v[0] - this.last[0], v[1] - this.last[1], v[2] - this.last[2]]) > 90) {
      let near: CarState | null = null, best = radius + 125; for (const c of alive) { const d = len([0, 1, 2].map((k) => c.body.pos[k] - b.pos[k])); if (d < best) { best = d; near = c; } }
      if (near) {
        const w = this.was.get(near.id) ?? near.body.vel, into = [0, 1, 2].reduce((s, k) => s + (w[k] * (b.pos[k] - near!.body.pos[k])) / (best || 1), 0); this.cool = 20;
        if (near.id !== this.prey || into > 450) { this.team = near.team; this.hits++; this.rest = alive.some((c) => c.team !== near!.team) ? 30 : 130; this.prey = null; } // hit back
        else { out.caught = near.id; this.hits = Math.max(0, this.hits - 3); this.rest = 150; this.prey = null; if (this.team < 0) this.team = 1 - near.team; }
      }
    }
    this.was.clear(); for (const c of cars) this.was.set(c.id, [...c.body.vel]);
    if (this.team < 0 && this.eager) this.idle++;
    if ((this.team >= 0 || this.idle > 180) && !this.rest && !alive.some((c) => c.id === this.prey)) { // pick someone: the closest on the other team, or whoever there is
      const foes = alive.filter((c) => c.team !== this.team), d = (c: CarState) => len([0, 1, 2].map((k) => c.body.pos[k] - b.pos[k])); const c = (foes.length ? foes : alive).reduce<CarState | null>((x, y) => (!x || d(y) < d(x) ? y : x), null); this.prey = c?.id ?? null; out.marked = this.prey;
    }
    const at = this.aim(cars); if (at) out.vel = this.steer(b, [at[0], at[1], Math.max(at[2], radius)]); this.last = [...(out.vel ?? v)]; return out;
  }
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)), clamp = (v: number) => Math.max(-1, Math.min(1, v));
/** Seconds a car needs to cover `d` uu starting at `v` uu/s, flat out. */
function runTime(d: number, v: number, boost: boolean) { let t = 0; for (; d > 0 && t < 5; t += 1 / 60) { const a = v < 0 ? 3500 : v < 1400 ? 1600 - v * 1.03 : v < 1410 ? 160 : 0; v = Math.min(2300, v + (a + (boost ? 990 : 0)) / 60); d -= v / 60; } return t; }
/** Seconds from pressing jump until the car has risen `h` uu (jump held, no second jump). */
function riseTime(h: number) { let z = 0, v = 292, t = 0; for (; z < h && t < 0.62; t += 1 / 120) { v += (t < 0.2 ? 1458 - 650 : -650) / 120; z += v / 120; } return t; }

/** What to try: be at (x, y) when the ball gets there, leaving at the last moment and jumping `lead` ticks before. */
interface Plan { at: number; x: number; y: number; margin: number; lead: number; dodge: boolean; }
interface Mem { jumped: number; go: boolean; }
/** Steps of a hidden arena in which a keeper tries things out: one car (id) and the ball. */
export interface Practice { arena: Arena; id: number; radius: number; }
const clampTo = (v: number, m: number) => Math.max(-m, Math.min(m, v));

/** How a bot plays the seeker ball. While the ball is on its way it practises saves in a hidden copy of the arena, a
 *  few per frame, and carries out the best one it has found. Between shots it reverses back into goal. */
export class Keeper {
  private plan: Plan | null = null; private score = -Infinity; private mem: Mem = { jumped: -1, go: false }; private seenHits = -1; private checked = 0; private rnd: number;
  private slop: number; private post: number; private every: number; private kicks: boolean; private err = [0, 0]; tries = 0;
  /** `skill` 0 (beginner) to 2; `post`: which of the team's keepers this is; `kicks`: takes blue's kickoffs. */
  constructor(id: number, skill: number, post = 0, kicks = post === 0) { this.kicks = kicks; this.rnd = (id * 48271 + 7) >>> 0; this.slop = [1.9, 0.6, 0][skill]; this.every = [10, 5, 3][skill]; this.post = post; }
  private random() { this.rnd = (Math.imul(this.rnd, 48271) + 11) >>> 0; return (this.rnd >>> 4) / 0x10000000; }
  reset() { this.plan = null; this.score = -Infinity; this.mem = { jumped: -1, go: false }; this.seenHits = -1; }

  act(me: CarState, ball: Body, h: Homing, path: { step: number; pos: number[][] } | null, tick: number, goal: GoalOf, practice: Practice | null): Input | null {
    if (!path || (h.team < 0 && me.team === 0 && this.kicks)) return null; // blue takes the kickoff
    const own = me.team === 0 ? -1 : 1, coming = h.team >= 0 && h.team !== me.team;
    if (h.hits !== this.seenHits) { this.seenHits = h.hits; this.plan = null; this.score = -Infinity; this.mem = { jumped: -1, go: false }; this.err = [(this.random() - 0.5) * 2, (this.random() - 0.5) * 2]; }
    if (coming && practice && (tick + this.post) % this.every === 0) this.practise(me, ball, h, path, tick, own, goal, practice);
    if (coming && this.plan && (this.score > 0 || this.plan.at - tick < 60 || this.mem.jumped >= 0)) { const p = this.plan; return drive(me, ball, h, { ...p, x: p.x + this.err[0] * 130 * this.slop, lead: p.lead < 0 ? -1 : p.lead + this.err[1] * 16 * this.slop }, this.mem, tick, own); }
    const side = this.post ? (this.post % 2 ? 420 : -420) : 0; return hold(me, coming ? 0 : clampTo(ball.pos[0] * 0.08, 250) + side, ball.pos[0] * 0.3, ball.pos[1], own * (4780 - this.post * 300), own);
  }

  /** One more try. Keeps the plan if it beats the one we have. */
  private practise(me: CarState, ball: Body, h: Homing, path: { step: number; pos: number[][] }, tick: number, own: number, goal: GoalOf, pr: Practice) {
    const late = this.plan && this.mem.go; let p: Plan, again = false;
    if (this.plan && this.score > -1e8 && tick - this.checked > 24) { p = this.plan; again = true; this.checked = tick; } // does the plan still work?
    else if (this.plan && this.random() < (this.score > 0 ? 0.75 : 0.5)) { const q = this.plan, i = Math.max(0, Math.min(path.pos.length - 1, Math.round((q.at - tick) / path.step + (this.random() - 0.5) * 10))), c = path.pos[i]; p = { at: tick + (i + 1) * path.step, x: c[0] + (this.random() - 0.5) * 120, y: c[1], margin: clampTo(q.margin + (this.random() - 0.5) * 0.2, 0.6), lead: q.lead < 0 ? (this.random() < 0.2 ? 20 : -1) : Math.max(2, q.lead + Math.round((this.random() - 0.5) * 16)), dodge: this.random() < 0.15 ? !q.dodge : q.dodge }; }
    else {
      const ok: number[] = [], from = me.body.pos[1] * own > 2600 ? 2800 : -2500; path.pos.forEach((c, i) => { const out = c[1] * own; if (out > from && out < 5050 && (me.body.pos[1] - c[1]) * own > -150 && c[2] < 330) ok.push(i); }); if (!ok.length) return;
      const i = ok[Math.floor(this.random() * ok.length)], c = path.pos[i], rise = c[2] - 17 - 75; p = { at: tick + (i + 1) * path.step, x: c[0], y: c[1], margin: this.random() * 0.35, lead: rise > 0 ? Math.round(riseTime(rise) * 120 + (this.random() - 0.5) * 14) : -1, dodge: this.random() < 0.5 };
    }
    if (late && !again && Math.abs(p.at - this.plan!.at) > 30) return; // already running: only small corrections
    const s = this.rehearse(me, ball, h, p, tick, own, goal, pr); this.tries++;
    if (again) this.score = s; else if (s > this.score) { this.plan = p; this.score = s; this.checked = tick; }
  }
  /** Play it out in the hidden arena. Higher is better; below 0 the ball got past. */
  private rehearse(me: CarState, ball: Body, h: Homing, p: Plan, tick: number, own: number, goal: GoalOf, pr: Practice): number {
    const a = pr.arena, H = h.clone(), m = { ...this.mem }, end = p.at + 70 - tick, hits = H.hits; let miss = 1e9, first = -1;
    a.setCar({ ...me, id: pr.id }); a.setBall(ball);
    for (let t = 0; t < end; t++) {
      const s = a.getState(), c = s.cars[0]; a.setInput(pr.id, drive(c, s.ball, H, p, m, tick + t, own)); a.step(1);
      const n = a.getState(), v = H.tick(n.ball, pr.radius, [{ ...n.cars[0], team: me.team }], goal); if (v) a.setBall({ ...n.ball, vel: v });
      const b = n.ball.pos, q = n.cars[0].body.pos; miss = Math.min(miss, Math.hypot(b[0] - q[0], b[1] - q[1], b[2] - q[2])); if (b[1] * own > 5130) return -miss;
      if (H.hits > hits && first < 0) first = t;
      if (first >= 0 && t > first + 40) { const out = -(v ?? n.ball.vel)[1] * own, up = Math.abs(n.ball.vel[2]); return out > 250 ? 1000 + out - up * 0.3 - Math.max(0, 4300 - p.y * own) * 0.2 - Math.max(0, 3700 - q[1] * own) * 0.3 : -50 + out * 0.1; } // on its way back out?
    }
    return first >= 0 ? 500 : -miss;
  }
}

/** Carry out a plan. */
function drive(me: CarState, ball: Body, h: Homing, p: Plan, m: Mem, tick: number, own: number): Input {
  const [x, y, z] = me.body.pos, f = me.body.rot, v = me.body.vel, sp = v[0] * f[0] + v[1] * f[1], yaw = Math.atan2(f[1], f[0]), t = (p.at - tick) / 120, turn = (tx: number, ty: number) => wrap(Math.atan2(ty - y, tx - x) - yaw);
  if (m.jumped >= 0 && (tick - m.jumped < 12 || !me.onGround)) {
    const air = (tick - m.jumped) / 120, near = Math.hypot(ball.pos[0] - x, ball.pos[1] - y, ball.pos[2] - z);
    if (p.dodge && air > 0.12 && air < 1.2 && !me.hasFlipped && near < 190 + (h.speed + 900) * 0.045) { const e = turn(ball.pos[0], ball.pos[1]); return { jump: air > 0.215 || p.lead < 26, pitch: -Math.cos(e), yaw: Math.sin(e), throttle: 1 }; }
    if (air < 0.2 && !(p.dodge && p.lead < 26 && air > 0.09)) return { jump: true, throttle: 1, boost: sp < 1900 };
    return { roll: clamp(f[5] * -2.5), pitch: clamp(-f[2] * 2.5), throttle: 1, boost: near < 900 && Math.abs(f[2]) < 0.3 };
  }
  if (!me.onGround) return { roll: clamp(f[5] * -2.5), pitch: clamp(-f[2] * 2.5), throttle: 1 };
  const d = Math.hypot(p.x - x, p.y - y), e = turn(p.x, p.y), late = t < -0.15;
  if (!m.go && !late && t > runTime(Math.max(0, d - 130), Math.max(0, sp), me.boost > 0) + p.margin) { // wait, facing the spot
    if (Math.abs(e) < 0.12) return { throttle: clamp(-sp / 150) }; if (d > 350) return { throttle: clamp((420 - Math.abs(sp)) / 100), steer: clamp(e * 4) }; return hold(me, p.x, ball.pos[0], ball.pos[1], own * 4780, own);
  }
  m.go = true;
  if (p.lead >= 0 && tick >= p.at - p.lead && !late) { m.jumped = tick; return { jump: true, throttle: 1, boost: true }; }
  if (late) return hold(me, 0, ball.pos[0], ball.pos[1], own * 4780, own);
  return { throttle: 1, steer: clamp(e * 3.5), boost: Math.abs(e) < 0.35 && sp < 2250, handbrake: Math.abs(e) > 1.4 && sp > 500 };
}

/** Be at (hx, hy) in front of the goal, facing (fx, fy). */
function hold(me: CarState, hx: number, fx: number, fy: number, hy: number, own: number): Input {
  if (!me.onGround) return { roll: clamp(me.body.rot[5] * -2.5), pitch: clamp(-me.body.rot[2] * 2.5), throttle: 1 };
  const [x, y] = me.body.pos, f = me.body.rot, v = me.body.vel, sp = v[0] * f[0] + v[1] * f[1], yaw = Math.atan2(f[1], f[0]), turn = (tx: number, ty: number) => wrap(Math.atan2(ty - y, tx - x) - yaw), d = Math.hypot(hx - x, hy - y), out = Math.abs(wrap(yaw + (own * Math.PI) / 2)), face = turn(fx, fy);
  if (d < 110 || (Math.abs(hx - x) < 170 && Math.abs(hy - y) < 260)) return Math.abs(face) > 0.2 && Math.abs(face) < 2.4 ? { throttle: sp < 550 ? 1 : 0, steer: clamp(face * 4), handbrake: Math.abs(face) > 0.9 && sp > 250 } : Math.abs(face) >= 2.4 ? { throttle: 1, steer: Math.sign(face), handbrake: sp > 300 } : { throttle: clamp(-sp / 150) };
  if (out < 1.15 && d < 3800) { // facing out already: reverse in, no turning round
    const e = wrap(Math.atan2(own * Math.max(420, (hy - y) * own), hx - x) - yaw - Math.PI), want = -Math.min(1400, Math.sqrt(2 * 1500 * Math.max(0, Math.abs(hy - y) - 40) + 1)); return { throttle: clamp((want - sp) / 120), steer: clamp(-e * 3) };
  }
  const go = (tx: number, ty: number, s: number, b: boolean): Input => { const e = turn(tx, ty); return { throttle: clamp((s - sp) / 120), steer: clamp(e * 3.5), handbrake: Math.abs(e) > 1.4 && sp > 500, boost: b && Math.abs(e) < 0.3 && sp < s - 60 }; };
  if (d < 900) return { ...go(fx, fy, 900, false), handbrake: Math.abs(face) > 0.9 }; // swing round to face out
  return go(hx, hy, Math.min(2300, 700 + d * 0.8), true);
}

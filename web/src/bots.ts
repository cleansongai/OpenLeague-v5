// Built-in bots: rule-based, three difficulty tiers, team rotation. Pure TypeScript (no rendering), so the
// same code runs in the browser and in the Node tournament test. Deterministic: inputs depend only on the
// sim state, the shared ball path and each bot's own small state machine.
//
// Control conventions (measured): pitch + = nose up, yaw + = turn right, roll + = right side down,
// steer + = turn right. Blue defends -Y, orange defends +Y.
import type { Arena, Input, SimState, CarState, Body } from '../sim/openleague-sim.ts';

export type Difficulty = 'rookie' | 'pro' | 'allstar';
export const DIFFICULTIES: { id: Difficulty; name: string; blurb: string }[] = [
  { id: 'rookie', name: 'Rookie', blurb: 'Slow, no boost, no flips' },
  { id: 'pro', name: 'Pro', blurb: 'Boosts, flips, rotates' },
  { id: 'allstar', name: 'All-Star', blurb: 'Fast reads, power shots, aerials' },
];

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const len2 = (a: V3) => Math.hypot(a[0], a[1]);
const norm = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const clamp = (x: number, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, x));
const fwdOf = (b: Body): V3 => [b.rot[0], b.rot[1], b.rot[2]];
const rightOf = (b: Body): V3 => [b.rot[3], b.rot[4], b.rot[5]];
const upOf = (b: Body): V3 => [b.rot[6], b.rot[7], b.rot[8]];

/** Predicted ball positions, one per `step` ticks, shared by all bots each tick. */
export interface BallPath { step: number; pos: V3[]; vel: V3[]; }

const PATH_TICKS = 4, PATH_LEN = 120 * 4 / PATH_TICKS; // 4 s

/** `steer`: bends the ball's course between steps (the seeker ball). */
export function predictBall(predictor: Arena, ball: Body, steer?: (b: Body, ticks: number) => Body): BallPath {
  predictor.setBall(ball);
  const pos: V3[] = [], vel: V3[] = [];
  for (let i = 0; i < PATH_LEN; i++) {
    predictor.step(PATH_TICKS);
    let b = predictor.getState().ball; if (steer) { b = steer(b, PATH_TICKS); predictor.setBall(b); }
    pos.push([...b.pos]); vel.push([...b.vel]);
  }
  return { step: PATH_TICKS, pos, vel };
}

interface Tier { maxThrottle: number; boost: boolean; flips: boolean; aerials: boolean; react: number; aimError: number; topSpeed: number; rotate: boolean; }
const TIERS: Record<Difficulty, Tier> = {
  rookie: { maxThrottle: 0.8, boost: false, flips: false, aerials: false, react: 24, aimError: 260, topSpeed: 1150, rotate: false },
  pro: { maxThrottle: 1, boost: true, flips: true, aerials: false, react: 8, aimError: 90, topSpeed: 1900, rotate: true },
  allstar: { maxThrottle: 1, boost: true, flips: true, aerials: true, react: 2, aimError: 0, topSpeed: 2200, rotate: true },
};

type Maneuver =
  | { kind: 'none' }
  | { kind: 'flip'; t: number; pitch: number; yaw: number }            // jump, release, flip
  | { kind: 'aerial'; t: number; target: V3; until: number };          // jump then fly to target

export class Bot {
  private tier: Tier;
  private man: Maneuver = { kind: 'none' };
  private target: V3 = [0, 0, 0];
  private targetT = 0; // seconds until the ball reaches the intercept (at the time it was picked)
  private targetTick = -1;
  private lastJump = false;
  private stuckTicks = 0;
  private unstick = 0;
  private lastThrottle = 0;
  /** Middle of the goals, when they aren't where the stadium has them. */
  goals: { own: V3; opp: V3 } | null = null;
  readonly name: string;
  readonly id: number;
  readonly team: number;
  readonly difficulty: Difficulty;
  private seed: number;

  constructor(id: number, team: number, difficulty: Difficulty, seed = 1) {
    this.id = id; this.team = team; this.difficulty = difficulty; this.seed = seed;
    this.tier = TIERS[difficulty];
    this.name = DIFFICULTIES.find((d) => d.id === difficulty)!.name;
  }

  /** Forget maneuvers (after resets, rewinds and goals). */
  reset() { this.man = { kind: 'none' }; this.targetTick = -1; this.lastJump = false; this.stuckTicks = 0; this.unstick = 0; }

  act(s: SimState, path: BallPath): Input {
    const me = s.cars.find((c) => c.id === this.id);
    if (!me || me.isDemoed) return {};
    const tick = Number(s.tick);
    const inp = this.decide(s, me, path, tick);
    this.lastThrottle = inp.throttle ?? 0;
    // Jump needs a release between presses
    if (inp.jump && this.lastJump && this.man.kind === 'none') inp.jump = false;
    this.lastJump = !!inp.jump;
    return inp;
  }

  // ---------------- decisions ----------------
  private decide(s: SimState, me: CarState, path: BallPath, tick: number): Input {
    if (this.man.kind !== 'none') {
      const out = this.runManeuver(me, tick);
      if (out) return out;
    }
    // Unstick: wedged against a post or lying on a side -> jump off, then back up
    const slow = len(me.body.vel as V3) < 120;
    const tipped = me.onGround && upOf(me.body)[2] < 0.5 && me.body.pos[2] < 120;
    this.stuckTicks = ((slow && Math.abs(this.lastThrottle) > 0.5) || tipped) ? this.stuckTicks + 1 : 0;
    if (this.unstick > 0) { this.unstick--; return this.unstick > 40 ? { jump: this.unstick > 52, throttle: -1, roll: 1 } : { throttle: -1, steer: 1 }; }
    if (this.stuckTicks > (tipped ? 20 : 120)) { this.stuckTicks = 0; this.unstick = 60; this.lastJump = false; return { jump: true, throttle: -1 }; }
    if (!me.onGround) return this.recover(me);

    const dir = this.team === 0 ? 1 : -1;               // attacking direction along Y
    const ownGoal: V3 = this.goals?.own ?? [0, -dir * 5120, 0], oppGoal: V3 = this.goals?.opp ?? [0, dir * 5200, 0];
    const ball = s.ball;
    const isKickoff = Math.abs(ball.pos[0]) < 1 && Math.abs(ball.pos[1]) < 1 && len(ball.vel as V3) < 1;

    // Team roles: the teammate who can reach the ball first attacks
    const mates = s.cars.filter((c) => c.team === this.team && !c.isDemoed);
    const eta = (c: CarState) => len2(sub(ball.pos as V3, c.body.pos as V3)) / 1400 + (this.onWrongSide(c, ball.pos as V3, dir) ? 1.2 : 0);
    const first = mates.reduce((a, b) => (eta(b) < eta(a) - 1e-6 || (Math.abs(eta(b) - eta(a)) <= 1e-6 && b.id < a.id) ? b : a), me);
    const attacker = !this.tier.rotate || first.id === me.id;

    if (isKickoff) return attacker ? this.kickoff(me, ball) : this.driveTo(me, add(ownGoal, [0, dir * 300, 0]), 0.6, false);
    if (!attacker) return this.support(me, ball, dir, ownGoal);

    // Intercept: the earliest predicted ball we can reach in time (re-read every `react` ticks)
    if (this.targetTick < 0 || tick - this.targetTick >= this.tier.react) {
      this.targetTick = tick;
      const pk = this.pickIntercept(me, path, oppGoal, ownGoal, dir);
      this.target = pk.p; this.targetT = pk.t;
    }
    const t = this.target;
    const toBall = len2(sub(ball.pos as V3, me.body.pos as V3));

    // Aerial for high balls (All-Star)
    if (this.tier.aerials && t[2] > 350 && t[2] < 1700 && me.boost > 30) {
      const d = len(sub(t, me.body.pos as V3));
      const idx = this.pathIndexNear(path, t);
      const tArrive = (idx + 1) * path.step / 120;
      const facing = dot(norm(sub([t[0], t[1], me.body.pos[2]], me.body.pos as V3)), fwdOf(me.body));
      if (facing > 0.85 && d / tArrive > 900 && d / tArrive < 2100 && tArrive < 2.2) {
        this.man = { kind: 'aerial', t: 0, target: t, until: tick + Math.round(tArrive * 120) + 20 };
        return { jump: true };
      }
    }
    const high = t[2] > 300;
    const aim: V3 = high ? [t[0], t[1], 0] : t;
    // Arrive on time: slow down if we'd be early (still full power when late or close)
    const timeLeft = this.targetT - (tick - this.targetTick) / 120;
    const dAim = len2(sub(aim, me.body.pos as V3));
    const speedNow = len(me.body.vel as V3);
    let cap = 1;
    if (timeLeft > 0.25 && dAim > 400) { const want = dAim / timeLeft; if (speedNow > want * 1.15) cap = 0; else if (speedNow > want) cap = 0.4; }
    const inp = this.driveTo(me, aim, cap, this.tier.boost && !high && cap === 1);

    // Shot / power flip when lined up and close
    const ballDir = norm(sub(ball.pos as V3, me.body.pos as V3));
    const lined = dot(ballDir, fwdOf(me.body)) > 0.93;
    const speed = len(me.body.vel as V3);
    if (this.tier.flips && lined && toBall < 330 && ball.pos[2] < 220 && speed > 900) {
      this.man = { kind: 'flip', t: 0, pitch: -1, yaw: 0 };
      return { ...inp, jump: true };
    }
    // Speed flip on long straight drives
    if (this.tier.flips && lined && toBall > 2200 && speed > 1100 && speed < 1700 && (me.boost < 10 || !this.tier.boost)) {
      this.man = { kind: 'flip', t: 0, pitch: -1, yaw: 0 };
      return { ...inp, jump: true };
    }
    return inp;
  }

  private onWrongSide(c: CarState, ball: V3, dir: number) { return (ball[1] - c.body.pos[1]) * dir < -200; }

  private pickIntercept(me: CarState, path: BallPath, oppGoal: V3, ownGoal: V3, dir: number): { p: V3; t: number } {
    const p0 = me.body.pos as V3;
    const reach = this.tier.topSpeed;
    let pick = path.pos[path.pos.length - 1], pickT = path.pos.length * path.step / 120;
    for (let i = 0; i < path.pos.length; i++) {
      const bp = path.pos[i];
      const t = (i + 1) * path.step / 120;
      const ground = bp[2] < 300 || this.tier.aerials;
      if (ground && len2(sub(bp, p0)) / reach < t) { pick = bp; pickT = t; break; }
    }
    // Approach from behind the ball relative to where we want it to go. If we're on the wrong side, go
    // around towards our own post first.
    const shotDir = norm([oppGoal[0] - pick[0], oppGoal[1] - pick[1], 0]);
    const err = this.tier.aimError ? ((this.id * 7919 + this.seed) % 1000 / 1000 - 0.5) * this.tier.aimError : 0;
    // Approach along the shot line: aim further behind the ball while far away, so the car arrives lined up
    const far = len2(sub(pick, p0));
    const behind = sub(pick, mul(shotDir, clamp(far * 0.45, 110, 1000)));
    if ((pick[1] - p0[1]) * dir < -150) {
      const side = p0[0] > pick[0] ? 1 : -1;
      return { p: [pick[0] + side * 500, pick[1] - dir * 600, 0], t: 0 };
    }
    void ownGoal;
    return { p: [behind[0] + err, behind[1], pick[2]], t: pickT };
  }

  private pathIndexNear(path: BallPath, p: V3) {
    let best = 0, bd = Infinity;
    path.pos.forEach((q, i) => { const d = len(sub(q, p)); if (d < bd) { bd = d; best = i; } });
    return best;
  }

  private support(me: CarState, ball: Body, dir: number, ownGoal: V3): Input {
    // Shadow: stay between ball and own goal, about 2000 uu back, drift centre
    const back: V3 = [ball.pos[0] * 0.5, ball.pos[1] - dir * 2200, 0];
    back[1] = this.team === 0 ? Math.max(back[1], ownGoal[1] + 400) : Math.min(back[1], ownGoal[1] - 400);
    const d = len2(sub(back, me.body.pos as V3));
    const inp = this.driveTo(me, back, d > 1200 ? 1 : d / 1200, this.tier.boost && d > 2500);
    // Grab nearby boost by not boosting; face the ball when parked
    if (d < 250) {
      const toBall = sub(ball.pos as V3, me.body.pos as V3);
      return { throttle: 0.15, steer: clamp(Math.atan2(dot(toBall, rightOf(me.body)), dot(toBall, fwdOf(me.body))) * 2) };
    }
    return inp;
  }

  private kickoff(me: CarState, ball: Body): Input {
    const d = len2(sub(ball.pos as V3, me.body.pos as V3));
    const inp = this.driveTo(me, [0, 0, 0], 1, this.tier.boost);
    if (this.tier.flips && d < 750 && d > 500 && len(me.body.vel as V3) > 1100) {
      this.man = { kind: 'flip', t: 0, pitch: -1, yaw: 0 };
      return { ...inp, jump: true };
    }
    return inp;
  }

  // ---------------- driving ----------------
  private driveTo(me: CarState, p: V3, throttleCap: number, allowBoost: boolean): Input {
    const to = sub(p, me.body.pos as V3);
    const f = fwdOf(me.body), r = rightOf(me.body);
    const ahead = dot(to, f), side = dot(to, r);
    const ang = Math.atan2(side, ahead);
    const dist = Math.hypot(ahead, side);
    const throttle = Math.min(this.tier.maxThrottle, throttleCap);
    if (Math.abs(ang) > 2.4 && dist < 600) return { throttle: -1, steer: -Math.sign(ang) }; // back up and turn
    return {
      throttle,
      steer: clamp(ang * 3),
      boost: allowBoost && Math.abs(ang) < 0.3 && dist > 500 && len(me.body.vel as V3) < 2250,
      handbrake: Math.abs(ang) > 1.7 && dist > 300,
    };
  }

  /** In the air without a maneuver: turn wheels-down and face the direction of travel. */
  private recover(me: CarState): Input {
    const f = fwdOf(me.body), r = rightOf(me.body), u = upOf(me.body);
    const w = me.body.angVel as V3;
    const pitch = clamp(-f[2] * 3 - dot(w, r) * 0.3);
    const roll = clamp(r[2] * 3 + dot(w, f) * 0.3);
    const v = me.body.vel as V3;
    const want = norm([v[0], v[1], 0]);
    const yaw = len2(v) > 300 && u[2] > 0.5 ? clamp(Math.atan2(dot(want, r), dot(want, f)) * 2) : 0;
    return { pitch, roll, yaw, throttle: 1 };
  }

  private runManeuver(me: CarState, tick: number): Input | null {
    const m = this.man;
    if (m.kind === 'flip') {
      m.t++;
      if (m.t <= 6) return { jump: true, throttle: 1 };          // first jump (hold)
      if (m.t <= 8) return { jump: false, throttle: 1 };         // release
      if (m.t === 9) return { jump: true, pitch: m.pitch, yaw: m.yaw, throttle: 1 }; // dodge
      if (m.t < 70 && !me.onGround) return { pitch: m.pitch, throttle: 1 }; // ride the flip
      this.man = { kind: 'none' };
      return null;
    }
    if (m.kind === 'aerial') {
      m.t++;
      if (tick > m.until || (me.onGround && m.t > 20) || me.boost <= 0 && m.t > 30) { this.man = { kind: 'none' }; return null; }
      const to = sub(m.target, me.body.pos as V3);
      const f = fwdOf(me.body), r = rightOf(me.body), u = upOf(me.body);
      const w = me.body.angVel as V3;
      // Aim slightly above the target to fight gravity
      const aimV: V3 = norm(add(to, [0, 0, Math.min(300, len(to) * 0.25)]));
      const pitch = clamp(Math.atan2(dot(aimV, u), dot(aimV, f)) * 4 - dot(w, r) * 0.6);
      const yaw = clamp(Math.atan2(dot(aimV, r), dot(aimV, f)) * 4 - dot(w, u) * 0.6);
      const roll = clamp(-dot(w, f) * 0.5);
      const facing = dot(aimV, f);
      return { jump: m.t < 12, boost: facing > 0.75, pitch, yaw, roll, throttle: 1 };
    }
    return null;
  }
}

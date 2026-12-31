// Built from src/bots.ts (GPL-3.0). Edit the .ts source, not this file.
const DIFFICULTIES = [
  { id: "rookie", name: "Rookie", blurb: "Slow, no boost, no flips" },
  { id: "pro", name: "Pro", blurb: "Boosts, flips, rotates" },
  { id: "allstar", name: "All-Star", blurb: "Fast reads, power shots, aerials" }
];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const len2 = (a) => Math.hypot(a[0], a[1]);
const norm = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const clamp = (x, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, x));
const fwdOf = (b) => [b.rot[0], b.rot[1], b.rot[2]];
const rightOf = (b) => [b.rot[3], b.rot[4], b.rot[5]];
const upOf = (b) => [b.rot[6], b.rot[7], b.rot[8]];
const PATH_TICKS = 4, PATH_LEN = 120 * 4 / PATH_TICKS;
function predictBall(predictor, ball, steer) {
  predictor.setBall(ball);
  const pos = [], vel = [];
  for (let i = 0; i < PATH_LEN; i++) {
    predictor.step(PATH_TICKS);
    let b = predictor.getState().ball;
    if (steer) {
      b = steer(b, PATH_TICKS);
      predictor.setBall(b);
    }
    pos.push([...b.pos]);
    vel.push([...b.vel]);
  }
  return { step: PATH_TICKS, pos, vel };
}
const TIERS = {
  rookie: { maxThrottle: 0.8, boost: false, flips: false, aerials: false, react: 24, aimError: 260, topSpeed: 1150, rotate: false },
  pro: { maxThrottle: 1, boost: true, flips: true, aerials: false, react: 8, aimError: 90, topSpeed: 1900, rotate: true },
  allstar: { maxThrottle: 1, boost: true, flips: true, aerials: true, react: 2, aimError: 0, topSpeed: 2200, rotate: true }
};
class Bot {
  tier;
  man = { kind: "none" };
  target = [0, 0, 0];
  targetT = 0;
  // seconds until the ball reaches the intercept (at the time it was picked)
  targetTick = -1;
  lastJump = false;
  stuckTicks = 0;
  unstick = 0;
  lastThrottle = 0;
  /** Middle of the goals, when they aren't where the stadium has them. */
  goals = null;
  name;
  id;
  team;
  difficulty;
  seed;
  constructor(id, team, difficulty, seed = 1) {
    this.id = id;
    this.team = team;
    this.difficulty = difficulty;
    this.seed = seed;
    this.tier = TIERS[difficulty];
    this.name = DIFFICULTIES.find((d) => d.id === difficulty).name;
  }
  /** Forget maneuvers (after resets, rewinds and goals). */
  reset() {
    this.man = { kind: "none" };
    this.targetTick = -1;
    this.lastJump = false;
    this.stuckTicks = 0;
    this.unstick = 0;
  }
  act(s, path) {
    const me = s.cars.find((c) => c.id === this.id);
    if (!me || me.isDemoed) return {};
    const tick = Number(s.tick);
    const inp = this.decide(s, me, path, tick);
    this.lastThrottle = inp.throttle ?? 0;
    if (inp.jump && this.lastJump && this.man.kind === "none") inp.jump = false;
    this.lastJump = !!inp.jump;
    return inp;
  }
  // ---------------- decisions ----------------
  decide(s, me, path, tick) {
    if (this.man.kind !== "none") {
      const out = this.runManeuver(me, tick);
      if (out) return out;
    }
    const slow = len(me.body.vel) < 120;
    const tipped = me.onGround && upOf(me.body)[2] < 0.5 && me.body.pos[2] < 120;
    this.stuckTicks = slow && Math.abs(this.lastThrottle) > 0.5 || tipped ? this.stuckTicks + 1 : 0;
    if (this.unstick > 0) {
      this.unstick--;
      return this.unstick > 40 ? { jump: this.unstick > 52, throttle: -1, roll: 1 } : { throttle: -1, steer: 1 };
    }
    if (this.stuckTicks > (tipped ? 20 : 120)) {
      this.stuckTicks = 0;
      this.unstick = 60;
      this.lastJump = false;
      return { jump: true, throttle: -1 };
    }
    if (!me.onGround) return this.recover(me);
    const dir = this.team === 0 ? 1 : -1;
    const ownGoal = this.goals?.own ?? [0, -dir * 5120, 0], oppGoal = this.goals?.opp ?? [0, dir * 5200, 0];
    const ball = s.ball;
    const isKickoff = Math.abs(ball.pos[0]) < 1 && Math.abs(ball.pos[1]) < 1 && len(ball.vel) < 1;
    const mates = s.cars.filter((c) => c.team === this.team && !c.isDemoed);
    const eta = (c) => len2(sub(ball.pos, c.body.pos)) / 1400 + (this.onWrongSide(c, ball.pos, dir) ? 1.2 : 0);
    const first = mates.reduce((a, b) => eta(b) < eta(a) - 1e-6 || Math.abs(eta(b) - eta(a)) <= 1e-6 && b.id < a.id ? b : a, me);
    const attacker = !this.tier.rotate || first.id === me.id;
    if (isKickoff) return attacker ? this.kickoff(me, ball) : this.driveTo(me, add(ownGoal, [0, dir * 300, 0]), 0.6, false);
    if (!attacker) return this.support(me, ball, dir, ownGoal);
    if (this.targetTick < 0 || tick - this.targetTick >= this.tier.react) {
      this.targetTick = tick;
      const pk = this.pickIntercept(me, path, oppGoal, ownGoal, dir);
      this.target = pk.p;
      this.targetT = pk.t;
    }
    const t = this.target;
    const toBall = len2(sub(ball.pos, me.body.pos));
    if (this.tier.aerials && t[2] > 350 && t[2] < 1700 && me.boost > 30) {
      const d = len(sub(t, me.body.pos));
      const idx = this.pathIndexNear(path, t);
      const tArrive = (idx + 1) * path.step / 120;
      const facing = dot(norm(sub([t[0], t[1], me.body.pos[2]], me.body.pos)), fwdOf(me.body));
      if (facing > 0.85 && d / tArrive > 900 && d / tArrive < 2100 && tArrive < 2.2) {
        this.man = { kind: "aerial", t: 0, target: t, until: tick + Math.round(tArrive * 120) + 20 };
        return { jump: true };
      }
    }
    const high = t[2] > 300;
    const aim = high ? [t[0], t[1], 0] : t;
    const timeLeft = this.targetT - (tick - this.targetTick) / 120;
    const dAim = len2(sub(aim, me.body.pos));
    const speedNow = len(me.body.vel);
    let cap = 1;
    if (timeLeft > 0.25 && dAim > 400) {
      const want = dAim / timeLeft;
      if (speedNow > want * 1.15) cap = 0;
      else if (speedNow > want) cap = 0.4;
    }
    const inp = this.driveTo(me, aim, cap, this.tier.boost && !high && cap === 1);
    const ballDir = norm(sub(ball.pos, me.body.pos));
    const lined = dot(ballDir, fwdOf(me.body)) > 0.93;
    const speed = len(me.body.vel);
    if (this.tier.flips && lined && toBall < 330 && ball.pos[2] < 220 && speed > 900) {
      this.man = { kind: "flip", t: 0, pitch: -1, yaw: 0 };
      return { ...inp, jump: true };
    }
    if (this.tier.flips && lined && toBall > 2200 && speed > 1100 && speed < 1700 && (me.boost < 10 || !this.tier.boost)) {
      this.man = { kind: "flip", t: 0, pitch: -1, yaw: 0 };
      return { ...inp, jump: true };
    }
    return inp;
  }
  onWrongSide(c, ball, dir) {
    return (ball[1] - c.body.pos[1]) * dir < -200;
  }
  pickIntercept(me, path, oppGoal, ownGoal, dir) {
    const p0 = me.body.pos;
    const reach = this.tier.topSpeed;
    let pick = path.pos[path.pos.length - 1], pickT = path.pos.length * path.step / 120;
    for (let i = 0; i < path.pos.length; i++) {
      const bp = path.pos[i];
      const t = (i + 1) * path.step / 120;
      const ground = bp[2] < 300 || this.tier.aerials;
      if (ground && len2(sub(bp, p0)) / reach < t) {
        pick = bp;
        pickT = t;
        break;
      }
    }
    const shotDir = norm([oppGoal[0] - pick[0], oppGoal[1] - pick[1], 0]);
    const err = this.tier.aimError ? ((this.id * 7919 + this.seed) % 1e3 / 1e3 - 0.5) * this.tier.aimError : 0;
    const far = len2(sub(pick, p0));
    const behind = sub(pick, mul(shotDir, clamp(far * 0.45, 110, 1e3)));
    if ((pick[1] - p0[1]) * dir < -150) {
      const side = p0[0] > pick[0] ? 1 : -1;
      return { p: [pick[0] + side * 500, pick[1] - dir * 600, 0], t: 0 };
    }
    return { p: [behind[0] + err, behind[1], pick[2]], t: pickT };
  }
  pathIndexNear(path, p) {
    let best = 0, bd = Infinity;
    path.pos.forEach((q, i) => {
      const d = len(sub(q, p));
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  }
  support(me, ball, dir, ownGoal) {
    const back = [ball.pos[0] * 0.5, ball.pos[1] - dir * 2200, 0];
    back[1] = this.team === 0 ? Math.max(back[1], ownGoal[1] + 400) : Math.min(back[1], ownGoal[1] - 400);
    const d = len2(sub(back, me.body.pos));
    const inp = this.driveTo(me, back, d > 1200 ? 1 : d / 1200, this.tier.boost && d > 2500);
    if (d < 250) {
      const toBall = sub(ball.pos, me.body.pos);
      return { throttle: 0.15, steer: clamp(Math.atan2(dot(toBall, rightOf(me.body)), dot(toBall, fwdOf(me.body))) * 2) };
    }
    return inp;
  }
  kickoff(me, ball) {
    const d = len2(sub(ball.pos, me.body.pos));
    const inp = this.driveTo(me, [0, 0, 0], 1, this.tier.boost);
    if (this.tier.flips && d < 750 && d > 500 && len(me.body.vel) > 1100) {
      this.man = { kind: "flip", t: 0, pitch: -1, yaw: 0 };
      return { ...inp, jump: true };
    }
    return inp;
  }
  // ---------------- driving ----------------
  driveTo(me, p, throttleCap, allowBoost) {
    const to = sub(p, me.body.pos);
    const f = fwdOf(me.body), r = rightOf(me.body);
    const ahead = dot(to, f), side = dot(to, r);
    const ang = Math.atan2(side, ahead);
    const dist = Math.hypot(ahead, side);
    const throttle = Math.min(this.tier.maxThrottle, throttleCap);
    if (Math.abs(ang) > 2.4 && dist < 600) return { throttle: -1, steer: -Math.sign(ang) };
    return {
      throttle,
      steer: clamp(ang * 3),
      boost: allowBoost && Math.abs(ang) < 0.3 && dist > 500 && len(me.body.vel) < 2250,
      handbrake: Math.abs(ang) > 1.7 && dist > 300
    };
  }
  /** In the air without a maneuver: turn wheels-down and face the direction of travel. */
  recover(me) {
    const f = fwdOf(me.body), r = rightOf(me.body), u = upOf(me.body);
    const w = me.body.angVel;
    const pitch = clamp(-f[2] * 3 - dot(w, r) * 0.3);
    const roll = clamp(r[2] * 3 + dot(w, f) * 0.3);
    const v = me.body.vel;
    const want = norm([v[0], v[1], 0]);
    const yaw = len2(v) > 300 && u[2] > 0.5 ? clamp(Math.atan2(dot(want, r), dot(want, f)) * 2) : 0;
    return { pitch, roll, yaw, throttle: 1 };
  }
  runManeuver(me, tick) {
    const m = this.man;
    if (m.kind === "flip") {
      m.t++;
      if (m.t <= 6) return { jump: true, throttle: 1 };
      if (m.t <= 8) return { jump: false, throttle: 1 };
      if (m.t === 9) return { jump: true, pitch: m.pitch, yaw: m.yaw, throttle: 1 };
      if (m.t < 70 && !me.onGround) return { pitch: m.pitch, throttle: 1 };
      this.man = { kind: "none" };
      return null;
    }
    if (m.kind === "aerial") {
      m.t++;
      if (tick > m.until || me.onGround && m.t > 20 || me.boost <= 0 && m.t > 30) {
        this.man = { kind: "none" };
        return null;
      }
      const to = sub(m.target, me.body.pos);
      const f = fwdOf(me.body), r = rightOf(me.body), u = upOf(me.body);
      const w = me.body.angVel;
      const aimV = norm(add(to, [0, 0, Math.min(300, len(to) * 0.25)]));
      const pitch = clamp(Math.atan2(dot(aimV, u), dot(aimV, f)) * 4 - dot(w, r) * 0.6);
      const yaw = clamp(Math.atan2(dot(aimV, r), dot(aimV, f)) * 4 - dot(w, u) * 0.6);
      const roll = clamp(-dot(w, f) * 0.5);
      const facing = dot(aimV, f);
      return { jump: m.t < 12, boost: facing > 0.75, pitch, yaw, roll, throttle: 1 };
    }
    return null;
  }
}
export {
  Bot,
  DIFFICULTIES,
  predictBall
};

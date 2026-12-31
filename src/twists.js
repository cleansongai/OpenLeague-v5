// Built from src/twists.ts (GPL-3.0). Edit the .ts source, not this file.
import { TWISTS } from "./pieces.js";
const T = 120, len = (v) => Math.hypot(v[0], v[1], v[2]);
class Twists {
  hits = 0;
  t = 0;
  cool = 0;
  frozen = null;
  thaw = 0;
  g = 0;
  rnd;
  last = null;
  radius;
  on;
  base;
  ball;
  constructor(on, base, ball, seed = 1) {
    this.on = on;
    this.base = base;
    this.ball = ball;
    this.radius = base.ballRadius;
    this.rnd = seed * 2654435761 >>> 0 || 1;
  }
  static title(on) {
    const l = TWISTS.filter((t) => on && t.id in on).map((t) => t.name);
    return l.length ? `\u2026but ${l.join(" and ")}` : "";
  }
  random() {
    this.rnd = Math.imul(this.rnd, 48271) + 11 >>> 0;
    return (this.rnd >>> 4) / 268435456;
  }
  /** Kickoff: the ball is back to normal. */
  reset(api) {
    this.hits = 0;
    this.t = 0;
    this.frozen = null;
    this.last = null;
    this.g = 0;
    this.radius = this.base.ballRadius;
    api.config({ ballRadius: this.base.ballRadius, gravityZ: this.base.gravityZ, ballMaxSpeed: "faster" in this.on ? Math.max(9e3, this.base.ballMaxSpeed) : this.base.ballMaxSpeed });
  }
  due(id) {
    const s = this.on[id];
    return s !== void 0 && this.t % Math.round(s * T) === 0;
  }
  tick(cur, api) {
    this.t++;
    if (this.cool > 0) this.cool--;
    const b = cur.ball, v = [...b.vel];
    if (this.ball) {
      if (this.last && !this.cool && !this.frozen && len([v[0] - this.last[0], v[1] - this.last[1], v[2] - this.last[2]]) > 90 && cur.cars.some((c) => !c.isDemoed && len([c.body.pos[0] - b.pos[0], c.body.pos[1] - b.pos[1], c.body.pos[2] - b.pos[2]]) < this.radius + 110 * Math.max(1, this.on.size ?? 1))) {
        this.hits++;
        this.cool = 20;
        if ("faster" in this.on) {
          const k = Math.min(1 + this.hits * this.on.faster / 100, 9e3 / (len(v) || 1), 4);
          if (k > 1) {
            b.vel = v.map((x) => x * k);
            api.setBall({ ...b });
          }
        }
        if ("grow" in this.on) {
          const r = Math.min(300, this.base.ballRadius * Math.min(3, 1 + this.hits * this.on.grow / 100));
          if (r !== this.radius) {
            const up = r - this.radius;
            this.radius = r;
            api.config({ ballRadius: r });
            api.setBall({ ...b, pos: [b.pos[0], b.pos[1], b.pos[2] + up] });
          }
        }
      }
      if (this.due("freeze") && !this.frozen) {
        this.frozen = structuredClone(b);
        this.thaw = this.t + 2 * T;
        api.message("Frozen!");
      }
      if (this.frozen) {
        if (this.t >= this.thaw) {
          api.setBall(this.frozen);
          this.frozen = null;
        } else api.setBall({ ...this.frozen, vel: [0, 0, 0], angVel: [0, 0, 0] });
        this.last = null;
        return;
      }
      if (this.due("shove")) {
        const a = this.random() * Math.PI * 2, s = 700 + this.random() * 1100;
        api.setBall({ ...b, vel: [b.vel[0] + Math.cos(a) * s, b.vel[1] + Math.sin(a) * s, b.vel[2] + 250 + this.random() * 500] });
      }
    }
    if (this.due("gravity")) {
      this.g = (this.g + 1) % 3;
      const k = [1, 0.35, 1.8][this.g];
      api.config({ gravityZ: this.base.gravityZ * k });
      api.message(["Normal gravity", "Moon gravity", "Heavy gravity"][this.g]);
    }
    if (this.due("swap") && cur.cars.length > 1) {
      const l = cur.cars.filter((c) => !c.isDemoed), bodies = l.map((c) => c.body);
      l.forEach((c, i) => api.setCar({ ...c, body: bodies[(i + 1) % l.length] }));
      api.message("Swap!");
    }
    this.last = [...b.vel];
  }
}
export {
  Twists
};

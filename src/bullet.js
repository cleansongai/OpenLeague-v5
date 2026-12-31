// Built from src/bullet.ts (GPL-3.0). Edit the .ts source, not this file.
import { inZone } from "./pieces.js";
import { Driver } from "./rounds.js";
const T = 120, DT = 1 / T, len = (a) => Math.hypot(a[0], a[1], a[2]), clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const WINDOW = { attack: Math.round(0.5 * T), freeze: Math.round(0.24 * T), grab: Math.round(0.5 * T) }, ICE = Math.round(1.5 * T), GRAB = 200;
const TOP = 5600, BULLET_PHYSICS = { ballMaxSpeed: 6e3, ballDrag: 0, ballHitForceScale: 0, ballGravityScale: 0, boostUsedPerSecond: 0, demosEnabled: false };
const reach = (speed) => 235 + speed * 0.06;
function fly(b, at, speed) {
  const to = [at[0] - b.pos[0], at[1] - b.pos[1], Math.max(at[2], 30) + 25 - b.pos[2]], d = len(to) || 1, sp = len(b.vel), turn = (2.6 + speed / 480) * DT * (1 + 500 / (d + 150)), dir = [0, 1, 2].map((k) => (sp > 1 ? b.vel[k] / sp : 0) + to[k] / d * turn), l = len(dir) || 1;
  return [0, 1, 2].map((k) => dir[k] / l * speed);
}
class Bullet {
  over = false;
  taken = /* @__PURE__ */ new Set();
  lowerIsBetter = false;
  players = /* @__PURE__ */ new Map();
  gone = [];
  minds = /* @__PURE__ */ new Map();
  prey = -1;
  hits = 0;
  by = -1;
  t = -3 * T;
  rest = 0;
  ice = 0;
  stale = 0;
  total;
  solo;
  nav;
  map;
  zones;
  o;
  rnd;
  cars = [];
  api = null;
  best = 0;
  constructor(nav, map, zones, cars, o) {
    this.nav = nav;
    this.map = map;
    this.zones = zones;
    this.o = o;
    this.rnd = o.seed * 2654435761 >>> 0 || 1;
    this.total = cars.length;
    this.solo = o.humans.length === 1;
    for (const id of cars) {
      this.players.set(id, { id, lives: o.lives, kos: 0, move: null, until: 0, dir: [1, 0], flipped: false, stick: [0, 0], grab: false, frozen: 0, safe: 0, saves: 0 });
      if (!o.humans.includes(id)) this.mind(id);
    }
  }
  mind(id) {
    this.minds.set(id, { driver: new Driver(id, this.nav), hits: -1, when: 0, rest: 0, plan: null, step: 0 });
  }
  random() {
    this.rnd = Math.imul(this.rnd, 48271) + 11 >>> 0;
    return (this.rnd >>> 4) / 268435456;
  }
  /** 9% faster with every parry, and faster from the start once time is up. */
  get speed() {
    return Math.min(TOP, (this.t > this.o.roundTime * T ? 2300 : 1500) * 1.09 ** this.hits);
  }
  get hunt() {
    return this.prey >= 0 && !this.rest && this.t >= 0 && !this.over ? { prey: this.prey, speed: this.speed, ...this.ice ? { ice: true } : {} } : null;
  }
  name(id) {
    return this.o.names.get(id) ?? "Someone";
  }
  goal() {
    return true;
  }
  frozen(id) {
    if (this.over || this.t < 0) return true;
    const p = id === void 0 ? null : this.players.get(id);
    return !!p && this.t < p.frozen;
  }
  thaw(id) {
    const p = this.players.get(id);
    return this.over ? 65535 : this.t < 0 ? -this.t : p && this.t < p.frozen ? p.frozen - this.t : 0;
  }
  toBot(id) {
    this.o.humans = this.o.humans.filter((h) => h !== id);
    if (this.players.has(id)) this.mind(id);
  }
  hud() {
    return { blackout: null, clock: this.t < 0 ? `Get ready ${Math.ceil(-this.t / T)}` : `${this.hits ? `${this.hits} ${this.hits === 1 ? "parry" : "parries"}   ` : ""}${this.ice ? "Frozen" : `${Math.round(this.speed * 0.036)} km/h`}   ${this.players.size} left` };
  }
  standings() {
    return [...[...this.players.values()].sort((a, b) => b.lives - a.lives || b.kos - a.kos), ...this.gone.slice().reverse()].map((p) => ({ id: p.id, name: this.name(p.id), lives: p.lives, kos: p.kos }));
  }
  /** Remembers the stick and the grab key, so that the tick a dodge starts we know which move it is. */
  press(c, i) {
    const p = this.players.get(c.id);
    if (!p) return i;
    if (this.frozen(c.id)) return {};
    p.stick = [-(i.pitch ?? 0), clamp((i.yaw ?? 0) + (i.roll ?? 0), -1, 1)];
    p.grab = !!i.handbrake;
    return i;
  }
  dodge(p, c) {
    const [a, b] = p.stick, R = c.body.rot, l = Math.hypot(R[0], R[1]) || 1, x = R[0] / l, y = R[1] / l, n = Math.hypot(a, b) || 1;
    p.move = p.grab ? "grab" : a < -0.35 && Math.abs(a) >= Math.abs(b) ? "freeze" : "attack";
    p.until = this.t + WINDOW[p.move];
    p.dir = [(x * a - y * b) / n, (y * a + x * b) / n];
    if (p.move !== "attack") this.api?.fx?.(p.move === "freeze" ? "freeze" : "magnet", c.body.pos);
  }
  /** Is this car's dodge meeting the ball right now? An attack has to go into it, not away from it. */
  meets(p, c, b, far) {
    if (!p.move || p.move === "grab" || this.t > p.until) return false;
    const x = b[0] - c.body.pos[0], y = b[1] - c.body.pos[1], h = Math.hypot(x, y);
    if (len([x, y, b[2] - c.body.pos[2]]) > far) return false;
    return p.move === "freeze" || h < 130 || (x * p.dir[0] + y * p.dir[1]) / h > -0.1;
  }
  pick(from, c) {
    const f = from ? from.dir : [1, 0], live = this.cars.filter((q) => q.id !== from?.id && this.players.has(q.id));
    if (!live.length) return -1;
    if (!c) return live[Math.floor(this.random() * live.length)].id;
    const score = (q) => {
      const x = q.body.pos[0] - c.body.pos[0], y = q.body.pos[1] - c.body.pos[1], d = Math.hypot(x, y) || 1;
      return (x * f[0] + y * f[1]) / (d * (Math.hypot(f[0], f[1]) || 1)) - d / 25e3 - (this.t < this.players.get(q.id).safe ? 3 : 0);
    };
    return live.reduce((a, b) => score(b) > score(a) ? b : a).id;
  }
  serve(api, wait) {
    this.hits = 0;
    this.prey = -1;
    this.by = -1;
    this.rest = wait;
    this.ice = 0;
    this.stale = 0;
    api.setBall?.(this.o.home, [0, 0, 0]);
  }
  tick(cur, api) {
    this.api = api;
    this.cars = cur.cars;
    if (this.over) return;
    if (this.t === -3 * T) this.serve(api, T);
    this.t++;
    if (this.t < 0) {
      api.setBall?.(this.o.home, [0, 0, 0]);
      return;
    }
    if (this.t === this.o.roundTime * T) api.message("Speed up! Every serve starts faster", 2500);
    for (const p2 of this.players.values()) {
      if (this.t > p2.until) p2.move = null;
      const c2 = this.cars.find((q) => q.id === p2.id);
      if (!c2) continue;
      if (c2.hasFlipped && !p2.flipped) this.dodge(p2, c2);
      p2.flipped = c2.hasFlipped;
      if (this.t < p2.frozen && this.t % 6 === 0) api.setCar({ ...c2, body: { ...c2.body, vel: [0, 0, 0], angVel: [0, 0, 0] } });
    }
    for (const p2 of [...this.players.values()]) {
      const c2 = this.cars.find((q) => q.id === p2.id), b2 = c2?.body.pos;
      if (!c2 || !b2) continue;
      if (b2[2] < this.map.killZ || c2.isDemoed || api.touching(c2) || this.zones.some((k) => k.kind === "kill" && inZone(k, b2[0], b2[1], b2[2], 30))) {
        this.out(p2, c2, null, api);
        if (this.over) return;
      }
    }
    if (this.rest > 0) {
      if (this.rest % 4 === 0) api.setBall?.(this.o.home, [0, 0, 0]);
      if (--this.rest) return;
      this.prey = this.pick(null, null);
      this.mark(api);
      return;
    }
    if (this.ice > 0) {
      this.thawing(cur.ball.pos, api);
      return;
    }
    const c = this.cars.find((q) => q.id === this.prey), p = this.players.get(this.prey);
    if (!c || !p) {
      this.prey = this.pick(null, null);
      this.mark(api);
      return;
    }
    const b = cur.ball, v = fly(b, c.body.pos, this.speed), near = (k) => len([0, 1, 2].map((q) => c.body.pos[q] - b.pos[q] - v[q] * DT * k)), d = near(0);
    this.stale++;
    if (this.meets(p, c, b.pos, reach(this.speed))) {
      if (p.move === "freeze") this.freeze(p, b.pos, api);
      else this.back(p, c, b.pos, api);
      return;
    }
    if (p.move === "grab") {
      const g = this.grabbed(p, c);
      if (g) {
        this.pass(p, c, g, api);
        return;
      }
    }
    if (Math.min(near(1), near(0.5)) < this.o.radius + 75) {
      this.out(p, c, b.pos, api);
      return;
    }
    if (this.stale > 6 * T || b.pos[2] < this.map.killZ - 500) {
      this.stale = 0;
      api.setBall?.([c.body.pos[0], c.body.pos[1], c.body.pos[2] + 1800], [0, 0, -this.speed]);
      return;
    }
    api.setBall?.(b.pos, v);
  }
  mark(api) {
    if (this.prey >= 0) api.message("It's after you!", 900, this.prey);
  }
  back(p, c, at, api) {
    this.hits++;
    this.best = Math.max(this.best, this.hits);
    p.saves++;
    p.move = null;
    this.by = p.id;
    this.prey = this.pick(p, c);
    this.stale = 0;
    const f = p.dir, s = this.speed;
    const pos = [at[0], at[1], Math.max(at[2], c.body.pos[2] + 40)];
    api.setBall?.(pos, [f[0] * s * 0.97, f[1] * s * 0.97, s * 0.12]);
    api.fx?.("punch", pos);
    this.mark(api);
  }
  freeze(p, at, api) {
    p.move = null;
    p.saves++;
    this.by = p.id;
    this.ice = ICE;
    this.stale = 0;
    api.setBall?.(at, [0, 0, 0]);
    api.fx?.("freeze", at);
    api.message("Frozen! Get away from it", 1400, p.id);
    this.nearest(at);
  }
  /** Who a frozen ball would take: the closest car, but never whoever hit it last. */
  nearest(at) {
    let best = Infinity, who = -1;
    for (const c of this.cars) {
      if (!this.players.has(c.id) || c.id === this.by) continue;
      const d = len([0, 1, 2].map((k) => c.body.pos[k] - at[k]));
      if (d < best) {
        best = d;
        who = c.id;
      }
    }
    this.prey = who;
  }
  thawing(at, api) {
    if (this.ice % 4 === 0) api.setBall?.(at, [0, 0, 0]);
    for (const p of this.players.values()) {
      const c = this.cars.find((q) => q.id === p.id);
      if (!c || p.id === this.by || !this.meets(p, c, at, 260)) continue;
      p.move = null;
      this.by = p.id;
      api.fx?.("punch", at);
      api.message("Yours now! It takes the closest of the others", 1500, p.id);
      break;
    }
    this.nearest(at);
    if (--this.ice) return;
    this.stale = 0;
    this.mark(api);
  }
  grabbed(p, c) {
    return this.cars.find((q) => {
      if (q.id === p.id || !this.players.has(q.id) || this.t < this.players.get(q.id).safe) return false;
      const d = [0, 1, 2].map((k) => q.body.pos[k] - c.body.pos[k]), l = len(d);
      return l < GRAB && (l < 125 || d[0] * p.dir[0] + d[1] * p.dir[1] > -0.2 * l);
    });
  }
  /** The target grabs someone: they take its place, and get dragged along for a moment. */
  pass(p, c, g, api) {
    p.move = null;
    p.saves++;
    this.by = p.id;
    this.prey = g.id;
    this.stale = 0;
    api.setCar({ ...g, body: { ...g.body, vel: [c.body.vel[0] * 0.4, c.body.vel[1] * 0.4, 260] } });
    api.fx?.("magnet", g.body.pos);
    api.message("Got them! It goes for them now", 1400, p.id);
    api.message(`${this.name(p.id)} grabbed you. It's after you!`, 1400, g.id);
  }
  out(p, c, at, api) {
    p.lives--;
    const by = at ? this.players.get(this.by) : void 0;
    if (by && by !== p) by.kos++;
    api.fx?.("shove", c.body.pos);
    const who = this.name(p.id), kmh = Math.round(this.speed * 0.036);
    const what = at ? by && by !== p ? `${this.name(by.id)} demolished ${who} at ${kmh} km/h` : `${who} was demolished at ${kmh} km/h` : `${who} fell off`;
    if (p.lives > 0) {
      api.message(what, 2e3);
      const s = this.zones.filter((z) => z.kind === "start"), far = s.length ? s[Math.floor(this.random() * s.length)] : null;
      p.frozen = this.t + Math.round(0.6 * T);
      p.safe = this.t + 2 * T;
      if (far) {
        const a = far.rot * Math.PI / 180, x = Math.cos(a), y = Math.sin(a);
        api.setCar({ ...c, isDemoed: false, onGround: true, hasFlipped: false, hasDoubleJumped: false, hasJumped: false, body: { pos: [far.x, far.y, far.z + 20], vel: [0, 0, 0], angVel: [0, 0, 0], rot: [x, y, 0, -y, x, 0, 0, 0, 1] } });
      }
    } else {
      this.players.delete(p.id);
      this.minds.delete(p.id);
      this.gone.push(p);
      api.message(`${what}. ${this.players.size} left`, 2200);
      if (this.players.size > 1) api.removeCar(p.id);
    }
    if (at || this.prey === p.id) this.serve(api, Math.round(1.6 * T));
    const me = this.o.humans[0], mine = this.gone.find((q) => q.id === me);
    if (this.players.size <= 1) {
      const w = [...this.players.values()][0];
      this.over = true;
      this.prey = -1;
      const won = w && w.id === me;
      api.end(this.solo ? won ? "You win!" : `${this.name(w?.id ?? -1)} wins` : `${this.name(w?.id ?? -1)} wins`, this.solo && w ? `${(won ? w : mine)?.saves ?? 0} saves, longest run ${this.best}` : `Longest run ${this.best} parries`, this.solo && won ? w.saves : null);
    } else if (this.solo && mine === p) {
      this.over = true;
      this.prey = -1;
      api.end("You're out!", `Place ${this.players.size + 1} of ${this.total}, with ${p.saves} saves`, null);
    }
  }
  bots(cur) {
    const out = /* @__PURE__ */ new Map();
    if (this.over || this.t < 0) return out;
    for (const [id, m] of this.minds) {
      const c = cur.cars.find((q) => q.id === id), p = this.players.get(id);
      if (!c || !p) continue;
      const b = cur.ball, R = c.body.rot, l = Math.hypot(R[0], R[1]) || 1;
      const stick = (at) => {
        const x = at[0] - c.body.pos[0], y = at[1] - c.body.pos[1], d2 = Math.hypot(x, y) || 1;
        return { pitch: -(x * R[0] + y * R[1]) / (d2 * l), yaw: (-x * R[1] + y * R[0]) / (d2 * l) };
      };
      if (m.plan) {
        const k = m.step++, prey = this.prey === id && !this.ice, rival2 = this.near(c);
        if (k < 6) {
          out.set(id, { jump: true, throttle: 1 });
          continue;
        }
        if (k < 9) {
          out.set(id, {});
          continue;
        }
        if (k < 14) {
          let s2 = m.plan === "freeze" ? { pitch: 1 } : stick(m.plan === "grab" && rival2 ? rival2.body.pos : b.pos);
          if (m.plan === "attack" && s2.pitch > 0.3) s2 = { pitch: 0, yaw: s2.yaw < 0 ? -1 : 1 };
          out.set(id, m.plan === "grab" ? { pitch: s2.pitch, roll: s2.yaw, handbrake: true, jump: true } : { ...s2, jump: true });
          continue;
        }
        if (k < 40 || k < 200 && !c.onGround) {
          out.set(id, k > 60 && prey ? {} : { throttle: 1 });
          continue;
        }
        m.plan = null;
      }
      if (this.ice && this.prey === id && this.random() < 6e-3 + 0.03 * this.o.skill && c.onGround && len([0, 1, 2].map((k) => b.pos[k] - c.body.pos[k])) < 480) {
        m.plan = "attack";
        m.step = 0;
      }
      if (m.driver.arrived && this.t > m.rest) {
        m.rest = this.t + 60;
        const n = this.nav.nodes.length;
        if (n) m.driver.go(c, Math.floor(this.random() * n));
      }
      const input = m.driver.input(c, this.o.drive * (this.prey === id ? 1 : 0.8), null, this.api);
      out.set(id, input);
      if (this.prey !== id || this.rest || this.ice || !c.onGround || m.plan) continue;
      const s = this.speed, to = [0, 1, 2].map((k) => c.body.pos[k] - b.pos[k]), d = len(to) || 1, closing = Math.max(300, (b.vel[0] * to[0] + b.vel[1] * to[1] + b.vel[2] * to[2] - c.body.vel[0] * to[0] - c.body.vel[1] * to[1]) / d);
      if (m.hits !== this.hits) {
        m.hits = this.hits;
        const slip = (1.05 - this.o.skill) * (0.1 + 0.3 * (s / TOP) ** 1.2) + 0.01 * Math.max(0, this.hits - 10), g = (this.random() + this.random() + this.random() - 1.5) / 1.5;
        m.when = 0.24 + g * slip * 2;
      }
      const eta = (d - reach(s) * 0.6) / closing, rival = this.near(c);
      let plan = null;
      if (eta < m.when) plan = this.random() < 0.04 + 0.05 * this.o.skill ? "freeze" : "attack";
      else if (eta > 0.5 && rival && this.random() < 0.02 + 0.05 * this.o.skill) plan = "grab";
      if (plan) {
        m.plan = plan;
        m.step = 1;
        out.set(id, { jump: true, throttle: 1 });
      }
    }
    return out;
  }
  near(c) {
    return this.cars.find((q) => q.id !== c.id && this.players.has(q.id) && len([0, 1, 2].map((k) => q.body.pos[k] - c.body.pos[k])) < 330);
  }
}
export {
  BULLET_PHYSICS,
  Bullet,
  GRAB,
  ICE,
  TOP,
  WINDOW,
  fly,
  reach
};

// Knockout: no ball, just cars. Dodge into someone to send them flying, dodge backwards to throw an attack back,
// hold powerslide while dodging to grab. Attack beats grab, grab beats block, block beats attack. Lose all your lives
// and you're out. Pure logic over sim state like the other rounds; any car can be a person or a bot.
import type { CarState, Input, SimState } from '../sim/openleague-sim.ts';
import { inZone, type MapInfo, type Zone } from './pieces.ts';
import type { Nav } from './nav.ts';
import type { Round, RoundApi, RoundHud } from './rounds.ts';

const T = 120, clamp = (v: number, a = -1, b = 1) => Math.max(a, Math.min(b, v)), wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const len = (a: number[]) => Math.hypot(...a), sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mmss = (t: number) => { const s = Math.max(0, Math.ceil(t / T)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
type V3 = [number, number, number];

/** One jump from the ground and two in the air. A dodge in the air counts as a jump. */
export class AirJumps {
  left = 2; held = false; private air = 0;
  /** What the car really gets to press, and the dodge it starts (stick direction: forward, right), if any. */
  press(onGround: boolean, i: Input, jumped = true): { input: Input; dodge: [number, number] | null; edge: boolean } {
    const edge = !!i.jump && !this.held; this.held = !!i.jump; this.air = onGround ? 0 : this.air + 1; if (onGround) this.left = 2; // the sim gives you 1.25 s after a jump to use the others
    if (!edge || this.air < 2) return { input: i, dodge: null, edge };
    if (this.left <= 0 || (jumped && this.air > 165)) return { input: { ...i, jump: false }, dodge: null, edge };
    this.left--; const f = -(i.pitch ?? 0), r = clamp((i.yaw ?? 0) + (i.roll ?? 0));
    return { input: i, dodge: Math.abs(f) + Math.abs(r) >= 0.5 ? [f, r] : null, edge };
  }
}

export interface KnockoutOptions { roundTime: number; lives: number; speed: number; skill: number; seed: number; humans: number[]; names: Map<number, string>; }
interface Move { kind: 'attack' | 'block' | 'grab'; until: number; dir: V3; hit: Set<number>; }
interface Fighter {
  id: number; lives: number; kos: number; place: number; jumps: AirJumps; move: Move | null; holds: number; heldBy: number; heldUntil: number;
  hitBy: number; hitAt: number; safeUntil: number; frozenUntil: number; outside: number; stun: number; cool: number;
}
interface Mind { prey: number; until: number; plan: 'attack' | 'block' | 'grab' | 'save' | null; step: number; stick: [number, number]; rest: number; }
/** For the player list on screen. */
export interface Standing { id: number; name: string; lives: number; kos: number; }
export const MOVE_TIME = { attack: 0.6 * T, block: 0.6 * T, grab: 0.5 * T };
const HOLD = 2.5 * T, OUTSIDE = 5 * T, REACH = 190;

export class Knockout implements Round {
  private solo: boolean;
  over = false; readonly taken = new Set<number>(); readonly lowerIsBetter = true;
  readonly fighters = new Map<number, Fighter>(); readonly gone: Fighter[] = []; private minds = new Map<number, Mind>();
  private t = -3 * T; private nav: Nav; private map: MapInfo; private zones: Zone[]; private o: KnockoutOptions; private rnd: number; private api: RoundApi | null = null;
  /** The safe zone: a ball around the middle of the platform. */
  readonly mid: V3; readonly from: number; private total: number; private sudden = false;
  constructor(nav: Nav, map: MapInfo, zones: Zone[], cars: number[], o: KnockoutOptions) {
    this.nav = nav; this.map = map; this.zones = zones; this.o = o; this.rnd = (o.seed * 2654435761) >>> 0 || 1; this.total = cars.length; this.solo = o.humans.length === 1;
    const N = nav.nodes, mean = (f: (n: { x: number; y: number; z: number }) => number) => (N.length ? N.reduce((a, n) => a + f(n), 0) / N.length : 0);
    this.mid = [mean((n) => n.x), mean((n) => n.y), mean((n) => n.z) + 150]; this.from = Math.max(1500, ...N.map((n) => len(sub([n.x, n.y, n.z], this.mid)))) + 1300;
    for (const id of cars) {
      this.fighters.set(id, { id, lives: o.lives, kos: 0, place: 0, jumps: new AirJumps(), move: null, holds: -1, heldBy: -1, heldUntil: 0, hitBy: -1, hitAt: -1e9, safeUntil: 0, frozenUntil: 0, outside: 0, stun: 0, cool: 0 });
      if (!o.humans.includes(id)) this.minds.set(id, { prey: -1, until: 0, plan: null, step: 0, stick: [1, 0], rest: 0 });
    }
  }
  private random() { this.rnd = (Math.imul(this.rnd, 48271) + 11) >>> 0; return (this.rnd >>> 4) / 0x10000000; }
  /** Ticks until this car can move again; 65535 = not known yet. */
  thaw(id: number) { const f = this.fighters.get(id); return this.over || (f && f.heldBy >= 0) ? 65535 : this.t < 0 ? -this.t : f && this.t < f.frozenUntil ? Math.ceil(f.frozenUntil - this.t) : 0; }
  /** Someone left: a bot takes their car. */
  toBot(id: number) { this.o.humans = this.o.humans.filter((h) => h !== id); if (this.fighters.has(id)) this.minds.set(id, { prey: -1, until: 0, plan: null, step: 0, stick: [1, 0], rest: 0 }); }
  name(id: number) { return this.o.names.get(id) ?? 'Someone'; }
  get radius() { const L = this.o.roundTime * T, k = clamp(this.t / L, 0, 1), end = Math.max(700, this.from * 0.4), late = clamp((this.t - L) / (60 * T), 0, 1); return (this.from + (end - this.from) * k) * (1 - late * 0.55); }
  /** Hits get stronger once time is up, so a round always ends. */
  get power() { return this.sudden ? 1.7 : 1; }
  goal() { return false; }
  frozen(id?: number) { if (this.over || this.t < 0) return true; const f = id === undefined ? null : this.fighters.get(id); return !!f && (f.heldBy >= 0 || this.t < f.frozenUntil); }
  hud(): RoundHud { return { blackout: null, clock: this.t < 0 ? `Get ready ${Math.ceil(-this.t / T)}` : `${this.sudden ? 'Sudden KO' : mmss(this.o.roundTime * T - this.t)}   ${this.fighters.size} left` }; }
  standings(): Standing[] { return [...[...this.fighters.values()].sort((a, b) => b.lives - a.lives || b.kos - a.kos), ...this.gone.slice().reverse()].map((f) => ({ id: f.id, name: this.name(f.id), lives: f.lives, kos: f.kos })); }
  dome() { return { mid: this.mid, r: this.radius }; }

  /** Every car's controls pass through here before the sim gets them. */
  press(c: CarState, i: Input): Input {
    const f = this.fighters.get(c.id); if (!f) return i; if (this.frozen(c.id)) { f.jumps.held = !!i.jump; return {}; }
    const p = f.jumps.press(c.onGround, i, c.hasJumped), R = c.body.rot, flat = Math.hypot(R[0], R[1]) || 1, fx = R[0] / flat, fy = R[1] / flat;
    const world = (d: [number, number]): V3 => { const l = Math.hypot(...d) || 1; return [(fx * d[0] - fy * d[1]) / l, (fy * d[0] + fx * d[1]) / l, 0]; }; // right of (fx, fy) is (-fy, fx) in the sim's axes
    if (f.holds >= 0 && p.edge && this.t > f.cool) { // throw, from the ground too
      const a = -(i.pitch ?? 0), b = clamp((i.yaw ?? 0) + (i.roll ?? 0)); this.throwHeld(f, c, world(Math.abs(a) + Math.abs(b) >= 0.3 ? [a, b] : [1, 0])); return { ...p.input, jump: false };
    }
    if (p.dodge && f.holds < 0 && this.t >= f.stun) {
      const [a, b] = p.dodge, kind = i.handbrake ? 'grab' : a < -0.35 && Math.abs(a) >= Math.abs(b) ? 'block' : 'attack';
      f.move = { kind, until: this.t + MOVE_TIME[kind], dir: world(p.dodge), hit: new Set() }; if (kind !== 'attack') this.api?.fx?.(kind === 'block' ? 'freeze' : 'magnet', c.body.pos);
    }
    return p.input;
  }
  private cars: CarState[] = [];
  private launch(id: number, dir: number[], speed: number, by: number) {
    const c = this.cars.find((q) => q.id === id), f = this.fighters.get(id); if (!c || !f || !this.api) return;
    this.letGo(f); const l = Math.hypot(dir[0], dir[1]) || 1, x = dir[0] / l, y = dir[1] / l, s = Math.min(3400, speed * this.power), up = 260 + s * 0.24;
    f.move = null; f.stun = this.t + 0.35 * T; f.jumps.left = 2; if (by >= 0) { f.hitBy = by; f.hitAt = this.t; }
    this.api.setCar({ ...c, onGround: false, hasJumped: false, hasFlipped: false, hasDoubleJumped: false, body: { ...c.body, pos: [c.body.pos[0], c.body.pos[1], c.body.pos[2] + 12], vel: [x * s, y * s, up], angVel: [-y * 3.5, x * 3.5, (this.random() - 0.5) * 3] } });
    this.api.fx?.('punch', c.body.pos);
  }
  private letGo(f: Fighter) { if (f.holds >= 0) { const v = this.fighters.get(f.holds); if (v) v.heldBy = -1; f.holds = -1; } if (f.heldBy >= 0) { const g = this.fighters.get(f.heldBy); if (g) g.holds = -1; f.heldBy = -1; } }
  private throwHeld(f: Fighter, c: CarState, dir: V3) { const v = f.holds; this.letGo(f); f.cool = this.t + 0.4 * T; f.move = null; this.launch(v, dir, 1750 + 0.4 * len(c.body.vel), f.id); }

  tick(cur: SimState, api: RoundApi) {
    this.api = api; this.cars = cur.cars; if (this.over) return; this.t++; if (this.t < 0) return;
    if (!this.sudden && this.t >= this.o.roundTime * T) { this.sudden = true; api.message('Sudden KO! Every hit is stronger', 2500); }
    const at = (id: number) => this.cars.find((q) => q.id === id), live = [...this.fighters.values()];
    // moves meet
    for (const f of live) {
      const m = f.move, c = at(f.id); if (!m || !c) continue; if (this.t > m.until) { f.move = null; continue; } if (m.kind === 'block') continue;
      for (const g of live) {
        const d = at(g.id); if (g === f || !d || !f.move || m.hit.has(g.id) || this.t < g.safeUntil || this.t < g.frozenUntil || g.heldBy >= 0) continue;
        const to = sub(d.body.pos, c.body.pos), far = len(to); if (far > REACH || (far > 125 && to[0] * m.dir[0] + to[1] * m.dir[1] < -0.2 * far)) continue;
        m.hit.add(g.id); const v = c.body.vel, sp = len(v), n = g.move?.kind, both = n === 'attack' && !!g.move && this.t <= g.move.until;
        if (m.kind === 'grab') {
          if (both) continue; // their attack is about to land, and wins
          this.letGo(g); f.move = null; g.move = null; f.holds = g.id; g.heldBy = f.id; f.heldUntil = this.t + HOLD; f.cool = this.t + 0.2 * T; f.jumps.left = Math.max(1, f.jumps.left); g.hitBy = f.id; g.hitAt = this.t;
          api.message('Got them! Dodge to throw', 1500, f.id); api.message(`${this.name(f.id)} has you!`, 1500, g.id); break;
        }
        const push = 750 + 0.85 * sp, dir = [m.dir[0] * 0.65 + (to[0] / (far || 1)) * 0.5, m.dir[1] * 0.65 + (to[1] / (far || 1)) * 0.5];
        if (n === 'block' && g.move && this.t <= g.move.until) { api.message('Blocked!', 1200, f.id); api.message('Blocked!', 1200, g.id); this.launch(f.id, [-dir[0], -dir[1]], push * 1.15, g.id); api.fx?.('freeze', d.body.pos); break; }
        if (both) { g.move!.hit.add(f.id); const w = len(d.body.vel); this.launch(g.id, dir, 500 + 0.45 * sp, f.id); this.launch(f.id, [-dir[0], -dir[1]], 500 + 0.45 * w, g.id); break; }
        this.launch(g.id, dir, push, f.id);
      }
    }
    // carrying
    for (const f of live) {
      if (f.holds < 0) continue; const c = this.cars.find((q) => q.id === f.id), v = this.cars.find((q) => q.id === f.holds), g = this.fighters.get(f.holds); if (!c || !v || !g) { this.letGo(f); continue; }
      if (this.t > f.heldUntil) { this.letGo(f); g.safeUntil = this.t + 0.6 * T; api.message('They got loose', 1200, f.id); continue; }
      const R = c.body.rot, p = c.body.pos; api.setCar({ ...v, onGround: false, body: { ...c.body, pos: [p[0] + R[0] * 150 + R[6] * 45, p[1] + R[1] * 150 + R[7] * 45, p[2] + R[2] * 150 + R[8] * 45] } });
    }
    // waiting to drop in again
    for (const f of live) if (this.t < f.frozenUntil) { const c = at(f.id); if (c && this.t % 6 === 0) api.setCar({ ...c, body: { ...c.body, vel: [0, 0, 0], angVel: [0, 0, 0] } }); }
    // a little boost back while you drive
    if (this.t % 60 === 0) for (const f of live) { const c = at(f.id); if (c && c.onGround && c.boost < 90 && f.heldBy < 0) api.setCar({ ...c, boost: Math.min(100, c.boost + 10) }); }
    // knocked out?
    const r = this.radius;
    for (const f of live) {
      const c = at(f.id); if (!c || !this.fighters.has(f.id)) continue; const [x, y, z] = c.body.pos;
      if (len(sub(c.body.pos, this.mid)) > r && this.t >= f.frozenUntil) { f.outside++; if (f.outside % T === 1) { const left = Math.ceil((OUTSIDE - f.outside) / T); if (left < 5 || f.outside === 1) api.message(`Get back in the safe zone! ${left}`, 1000, f.id); } } else f.outside = 0;
      if (z < this.map.killZ || c.isDemoed || f.outside > OUTSIDE || api.touching(c) || this.zones.some((k) => k.kind === 'kill' && inZone(k, x, y, z, 30))) this.knock(f, c, api);
      if (this.over) return;
    }
    if (this.fighters.size <= 1) this.finish(api);
  }
  private knock(f: Fighter, c: CarState, api: RoundApi) {
    this.letGo(f); f.lives--; f.outside = 0; f.move = null; const by = this.t - f.hitAt < 10 * T ? this.fighters.get(f.hitBy) : undefined; if (by && by !== f) by.kos++; f.hitBy = -1;
    api.fx?.('shove', c.body.pos); const who = by && by !== f ? `${this.name(by.id)} knocked out ${this.name(f.id)}` : `${this.name(f.id)} is out of the arena`;
    if (f.lives > 0) {
      api.message(`${who}  ·  ${f.lives} ${f.lives === 1 ? 'life' : 'lives'} left`, 1800); const p = this.spot(f.id), a = Math.atan2(this.mid[1] - p[1], this.mid[0] - p[0]), k = Math.cos(a), s = Math.sin(a);
      f.frozenUntil = this.t + 1.2 * T; f.safeUntil = f.frozenUntil + 1.8 * T; f.jumps = new AirJumps();
      api.setCar({ ...c, boost: 100, onGround: false, isDemoed: false, hasJumped: false, hasFlipped: false, hasDoubleJumped: false, body: { pos: [p[0], p[1], p[2] + 260], vel: [0, 0, 0], angVel: [0, 0, 0], rot: [k, s, 0, -s, k, 0, 0, 0, 1] } }); return;
    }
    f.place = this.fighters.size; this.fighters.delete(f.id); this.gone.push(f);
    const solo = this.solo && this.o.humans[0] === f.id; if (solo) { this.over = true; api.end("You're out!", `Place ${f.place} of ${this.total}, with ${f.kos} KO${f.kos === 1 ? '' : 's'}, after ${mmss(this.t)}`, null); return; }
    api.message(`${who}. That was the last life!`, 2200); api.removeCar(f.id);
  }
  private finish(api: RoundApi) {
    this.over = true; const w = [...this.fighters.values()][0], solo = this.solo; if (!w) { api.end('Nobody is left', 'A draw', null); return; }
    if (solo && w.id === this.o.humans[0]) api.end('Last car standing!', `${w.kos} KO${w.kos === 1 ? '' : 's'} in ${(this.t / T).toFixed(1)} s`, this.t); else api.end(`${this.name(w.id)} wins!`, `${w.kos} KO${w.kos === 1 ? '' : 's'}, ${w.lives} ${w.lives === 1 ? 'life' : 'lives'} left`, null);
  }
  /** Somewhere to drop back in: on the platform, well inside the safe zone, away from the others. */
  private spot(id: number): V3 {
    const r = this.radius * 0.62, others = this.cars.filter((c) => c.id !== id && this.fighters.has(c.id)); let best: V3 = [this.mid[0], this.mid[1], this.mid[2]], score = -1;
    const N = this.nav.nodes; for (let i = 0; i < 40; i++) { const n = N[Math.floor(this.random() * N.length)], p: V3 = [n.x, n.y, n.z]; if (len(sub(p, this.mid)) > r || n.out.length < 6) continue; const d = Math.min(3000, ...others.map((c) => len(sub(c.body.pos, p)))); if (d > score) { score = d; best = p; } }
    return best;
  }

  // ---------------- bots ----------------
  bots(cur: SimState): Map<number, Input> {
    const out = new Map<number, Input>(); this.cars = cur.cars;
    for (const [id, m] of this.minds) { const c = cur.cars.find((q) => q.id === id), f = this.fighters.get(id); if (!c || !f) continue; out.set(id, this.frozen(id) ? {} : this.think(c, f, m, cur)); }
    return out;
  }
  private think(c: CarState, f: Fighter, m: Mind, cur: SimState): Input {
    const [x, y, z] = c.body.pos, R = c.body.rot, v = c.body.vel, sp = v[0] * R[0] + v[1] * R[1], flat = Math.hypot(R[0], R[1]) || 1, fx = R[0] / flat, fy = R[1] / flat, skill = this.o.skill;
    const local = (dx: number, dy: number): [number, number] => { const l = Math.hypot(dx, dy) || 1; return [(dx * fx + dy * fy) / l, (-dx * fy + dy * fx) / l]; };
    const dodge = (s: [number, number], grab = false): Input => ({ pitch: -s[0], yaw: grab ? 0 : s[1], roll: grab ? s[1] : 0, handbrake: grab, jump: true });
    // a planned move: jump, let go, dodge
    if (m.plan) {
      const k = m.step++; if (k < 9) return { jump: true, throttle: 1 }; if (k < 12) return {}; if (k < 20) return dodge(m.stick, m.plan === 'grab'); if (k < 70 && !c.onGround) return {}; m.plan = null; m.rest = this.t + 40 + this.random() * 130 * (1.4 - skill);
    }
    if (f.holds >= 0) { // carry them towards the edge, then throw outwards
      const o = [x - this.mid[0], y - this.mid[1]], l = Math.hypot(o[0], o[1]) || 1, out = l < 60 ? local(fx, fy) : local(o[0], o[1]), left = f.heldUntil - this.t; if (left < HOLD * (0.35 + 0.3 * skill)) return this.t % 8 < 4 ? {} : dodge(out); return { throttle: 1, steer: clamp(Math.atan2(out[1], out[0]) * 3) };
    }
    if (!c.onGround) { // in the air: get back over the platform
      const under = this.nav.nearest(x + v[0] * 0.35, y + v[1] * 0.35, this.mid[2] - 150, 260) >= 0, to = local(this.mid[0] - x, this.mid[1] - y);
      if (!under && this.t >= f.stun && f.jumps.left > 0 && (v[2] < 100 || f.jumps.left === 2) && this.t % 40 < 6 && this.random() < 0.3 + skill) return dodge(to);
      const up = R[8] < 0.7 ? clamp(-R[5] * 2) : 0; return { yaw: clamp(Math.atan2(to[1], to[0]) * 1.5), pitch: clamp(-R[2] * 1.5 - 0.1), roll: up, boost: !under && to[0] > 0.8 && c.boost > 0 };
    }
    if (R[8] < 0.3) return { jump: this.t % 50 < 8, roll: 1 };
    if (this.t > m.until || !this.fighters.has(m.prey)) { const l = cur.cars.filter((q) => q.id !== c.id && this.fighters.has(q.id)).sort((a, b) => len(sub(a.body.pos, c.body.pos)) - len(sub(b.body.pos, c.body.pos))); m.prey = l[this.random() < 0.65 ? 0 : Math.floor(this.random() * l.length)]?.id ?? -1; m.until = this.t + 200 + this.random() * 300; }
    // someone dodging at us: block, if we notice in time
    if (this.t > m.rest) for (const g of this.fighters.values()) if (g.id !== f.id && g.move?.kind === 'attack') { const a = cur.cars.find((q) => q.id === g.id); if (!a) continue; const d = sub(c.body.pos, a.body.pos), l = len(d); if (l < 750 && (a.body.vel[0] * d[0] + a.body.vel[1] * d[1]) / l > 500 && !g.move.hit.has(f.id) && this.random() < 0.05 + 0.12 * skill) { m.plan = 'block'; m.step = 0; m.stick = [-1, 0]; return { jump: true }; } }
    const prey = cur.cars.find((q) => q.id === m.prey), look = 0.16 + Math.abs(sp) / 6000; let tx = this.mid[0], ty = this.mid[1];
    const safe = (px: number, py: number) => this.nav.nearest(px, py, z - 17, 230) >= 0 && Math.hypot(px - this.mid[0], py - this.mid[1]) < this.radius * 0.95, edge = !safe(x + v[0] * look, y + v[1] * look) || !safe(x + v[0] * look * 0.5, y + v[1] * look * 0.5);
    if (prey && !edge) {
      const p = prey.body, d = len(sub(p.pos, c.body.pos)), lead = Math.min(0.6, d / 1800), px = p.pos[0] + p.vel[0] * lead, py = p.pos[1] + p.vel[1] * lead; if (safe(px, py)) { tx = px; ty = py; }
      const s = local(px - x, py - y), pf = this.fighters.get(prey.id)!, near = 260 + Math.max(0, sp) * 0.3;
      if (d < near && d > 120 && this.t > m.rest && this.t > pf.safeUntil && Math.abs(p.pos[2] - z) < 260 && s[0] > 0.6 && safe(x + s[0] * 500 * fx, y + s[0] * 500 * fy)) { m.plan = this.random() < (pf.move?.kind === 'block' ? 0.8 : 0.22) ? 'grab' : 'attack'; m.step = 0; m.stick = s; return { jump: true, throttle: 1 }; }
    }
    const err = wrap(Math.atan2(ty - y, tx - x) - Math.atan2(fy, fx)); if (edge && Math.abs(err) > 0.8) return { throttle: sp > 100 ? -1 : -0.4, steer: clamp(-err * 2) };
    const want = Math.min(this.o.speed, Math.abs(err) > 0.9 ? 500 : Math.abs(err) > 0.35 ? 900 : this.o.speed);
    return { throttle: clamp((want - sp) / 150), steer: clamp(err * 3), handbrake: Math.abs(err) > 1.6 && sp > 400, boost: Math.abs(err) < 0.2 && want > 1450 && sp < want && c.boost > 25 };
  }
}
/** Physics Knockout runs on: nobody is demolished, and AirJumps does the counting. */
export const KNOCKOUT_PHYSICS = { demosEnabled: false, unlimitedFlips: true, unlimitedDoubleJumps: true, bumpForceScale: 1.2, boostUsedPerSecond: 40 };

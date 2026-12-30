// Power-Ups: every car gets a random power, uses it, and waits for the next one. Pure logic over sim state with a
// seeded generator; bots decide for themselves when to use theirs.
import type { Body, CarState, SimState } from '../sim/openleague-sim.ts';

export interface PowerApi { setBall(b: Body): void; setCar(c: CarState): void; message(t: string): void; fx(kind: string, at: number[]): void; }
export const POWERS: { id: string; name: string; icon: string; ball: boolean; help: string }[] = [
  { id: 'punch', name: 'Long Punch', icon: '👊', ball: true, help: 'Launches the ball away from you, even from across the pitch.' },
  { id: 'shove', name: 'Shockwave', icon: '💥', ball: false, help: 'Blasts nearby opponents away.' },
  { id: 'freeze', name: 'Freeze', icon: '❄️', ball: true, help: 'Stops the ball where it is for a moment.' },
  { id: 'magnet', name: 'Magnet', icon: '🧲', ball: true, help: 'Pulls the ball towards you for 5 seconds.' },
  { id: 'swap', name: 'Trade Places', icon: '🔄', ball: false, help: 'You and the nearest opponent change places.' },
  { id: 'grapple', name: 'Grapple', icon: '🪝', ball: true, help: 'Reels you in to the ball.' },
  { id: 'sticky', name: 'Sticky Car', icon: '🍯', ball: true, help: 'For 5 seconds the ball sticks to your car when you touch it.' },
  { id: 'twister', name: 'Twister', icon: '🌪️', ball: true, help: 'A whirlwind around you lifts the ball and opponents.' },
  { id: 'dash', name: 'Dash', icon: '⚡', ball: false, help: 'A sudden burst of speed the way you are facing.' },
];
const T = 120, DT = 1 / T, sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], len = (v: number[]) => Math.hypot(v[0], v[1], v[2]);
type V3 = [number, number, number];
const plus = (a: number[], b: number[], k: number): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
interface Slot { held: string | null; wait: number; heldFor: number; }
interface Effect { id: string; by: number; left: number; ball?: Body; rel?: number[]; }

export class Powers {
  private slots = new Map<number, Slot>(); private fx: Effect[] = []; private rnd: number;
  readonly every: number; private ball: boolean; private player: number;
  constructor(every: number, ball: boolean, player: number, seed = 1) { this.every = Math.max(1, every) * T; this.ball = ball; this.player = player; this.rnd = (seed * 2654435761) >>> 0 || 1; }
  private random() { this.rnd = (Math.imul(this.rnd, 48271) + 11) >>> 0; return (this.rnd >>> 4) / 0x10000000; }
  reset() { this.slots.clear(); this.fx = []; }
  /** What a car holds, or how long until its next one (0..1). */
  state(id: number) { const s = this.slots.get(id); return { power: POWERS.find((p) => p.id === s?.held) ?? null, ready: s ? 1 - s.wait / this.every : 0, active: this.fx.filter((e) => e.by === id && e.left > 0).map((e) => e.id) }; }
  give(id: number, power: string) { this.slots.set(id, { held: power, wait: 0, heldFor: 0 }); }

  /** Use a car's power. Returns false (and keeps it) when there's nothing in reach. */
  use(id: number, cur: SimState, api: PowerApi): boolean {
    const s = this.slots.get(id), me = cur.cars.find((c) => c.id === id); if (!s?.held || !me || me.isDemoed) return false;
    const p = s.held, d = sub(cur.ball.pos, me.body.pos), far = len(d), foes = cur.cars.filter((c) => c.id !== id && !c.isDemoed && (c.team !== me.team || cur.cars.every((q) => q.team === me.team))).sort((a, b) => len(sub(a.body.pos, me.body.pos)) - len(sub(b.body.pos, me.body.pos)));
    const say = (t: string) => { if (id === this.player) api.message(t); return false; };
    if (['punch', 'magnet', 'grapple', 'freeze'].includes(p) && far > { punch: 2600, magnet: 3500, grapple: 4500, freeze: 1e9 }[p as 'punch']) return say('The ball is too far away');
    if (p === 'swap' && !foes.length) return say('Nobody to trade places with');
    if (p === 'punch') { const u = plus([0, 0, 0], d, 1 / (far || 1)); api.setBall({ ...cur.ball, vel: [u[0] * 3000, u[1] * 3000, Math.max(u[2] * 3000, 0) + 450] }); }
    if (p === 'shove') { const hit = foes.filter((c) => len(sub(c.body.pos, me.body.pos)) < 2000); if (!hit.length) return say('Nobody is close enough'); for (const c of hit) { const q = sub(c.body.pos, me.body.pos), l = len(q) || 1, k = 2100 * (1 - l / 3200); api.setCar({ ...c, onGround: false, body: { ...c.body, vel: [c.body.vel[0] + (q[0] / l) * k, c.body.vel[1] + (q[1] / l) * k, c.body.vel[2] + 520] } }); } }
    if (p === 'swap') { const c = foes[0]; api.setCar({ ...c, body: me.body }); api.setCar({ ...me, body: c.body }); }
    if (p === 'dash') { const f = me.body.rot; api.setCar({ ...me, body: { ...me.body, vel: plus(me.body.vel, [f[0], f[1], f[2]], 1500) } }); }
    if (p === 'freeze') this.fx.push({ id: p, by: id, left: 2.5 * T, ball: structuredClone(cur.ball) });
    if (p === 'magnet' || p === 'sticky' || p === 'twister') this.fx.push({ id: p, by: id, left: 5 * T });
    if (p === 'grapple') this.fx.push({ id: p, by: id, left: 1.8 * T });
    s.held = null; s.wait = this.every; s.heldFor = 0; api.fx(p, [...me.body.pos]); return true;
  }

  /** Once per tick after the sim. `wants`: the player pressed the button. */
  tick(cur: SimState, wants: boolean | Set<number>, api: PowerApi, radius: number, people?: Set<number>) {
    const asks = (id: number) => (wants instanceof Set ? wants.has(id) : wants && id === this.player), human = (id: number) => (people ? people.has(id) : id === this.player);
    const pool = POWERS.filter((p) => this.ball || !p.ball);
    for (const c of cur.cars) {
      let s = this.slots.get(c.id); if (!s) this.slots.set(c.id, (s = { held: null, wait: this.every * 0.5, heldFor: 0 }));
      if (s.held === null) { if (--s.wait <= 0) { s.wait = 0; s.heldFor = 0; s.held = pool[Math.floor(this.random() * pool.length)].id; } continue; }
      s.heldFor++;
      if (human(c.id)) { if (asks(c.id)) this.use(c.id, cur, api); } else if (s.heldFor > 60 && s.heldFor % 15 === 0 && this.botWants(c, s, cur)) this.use(c.id, cur, api);
    }
    for (const e of this.fx) { if (--e.left < 0) continue; const me = cur.cars.find((c) => c.id === e.by); if (!me || me.isDemoed) { e.left = 0; continue; } this.effect(e, me, cur, api, radius); }
    this.fx = this.fx.filter((e) => e.left > 0);
  }
  private effect(e: Effect, me: CarState, cur: SimState, api: PowerApi, radius: number) {
    const b = cur.ball, d = sub(me.body.pos, b.pos), far = len(d) || 1;
    if (e.id === 'freeze') { if (e.left <= 1) api.setBall({ ...e.ball! }); else api.setBall({ ...e.ball!, vel: [0, 0, 0], angVel: [0, 0, 0] }); }
    if (e.id === 'magnet' && far < 3500 && far > radius + 90) { const k = 2600 * DT; b.vel = plus(plus(b.vel, d, k / far), [0, 0, 1], 260 * DT); api.setBall({ ...b }); }
    if (e.id === 'grapple') { if (far < radius + 140) { e.left = 0; return; } const v = plus(me.body.vel, d, (-5200 * DT) / far), l = len(v); api.setCar({ ...me, onGround: false, body: { ...me.body, vel: plus([0, 0, 0], v, Math.min(1, 2300 / (l || 1))) } }); }
    if (e.id === 'sticky') {
      const R = me.body.rot; if (!e.rel) { if (far < radius + 105) { const o = sub(b.pos, me.body.pos); e.rel = [0, 3, 6].map((i) => o[0] * R[i] + o[1] * R[i + 1] + o[2] * R[i + 2]); } else return; }
      const o = e.rel, p = [0, 1, 2].map((k) => me.body.pos[k] + o[0] * R[k] + o[1] * R[3 + k] + o[2] * R[6 + k]) as V3; if (p[2] < radius) p[2] = Math.max(p[2], Math.min(radius, me.body.pos[2] + radius)); api.setBall({ ...b, pos: p, vel: [...me.body.vel] as V3, angVel: [0, 0, 0] });
    }
    if (e.id === 'twister') {
      const spin = (x: Body, near: number): V3 | null => { const q = sub(x.pos, me.body.pos), r = Math.hypot(q[0], q[1]) || 1; if (r > near || q[2] > 1500) return null; const k = 2400 * DT; return [x.vel[0] - (q[1] / r) * k - (q[0] / r) * k * 0.7, x.vel[1] + (q[0] / r) * k - (q[1] / r) * k * 0.7, x.vel[2] + 1250 * DT]; };
      const v = spin(b, 1500); if (v && this.ball) api.setBall({ ...b, vel: v }); for (const c of cur.cars) if (c.team !== me.team && !c.isDemoed) { const w = spin(c.body, 1100); if (w) api.setCar({ ...c, onGround: false, body: { ...c.body, vel: w } }); }
    }
  }
  private botWants(c: CarState, s: Slot, cur: SimState) {
    const b = cur.ball.pos, me = c.body.pos, far = len(sub(b, me)), dir = c.team === 0 ? 1 : -1, behind = (b[1] - me[1]) * dir > 0, danger = b[1] * dir < -2600 && cur.ball.vel[1] * dir < -400, foe = Math.min(...cur.cars.filter((q) => q.team !== c.team).map((q) => len(sub(q.body.pos, me))));
    switch (s.held) {
      case 'punch': return far < 2300 && behind && Math.abs(b[0] - me[0]) < Math.abs(b[1] - me[1]) + 300;
      case 'freeze': return danger; case 'magnet': return far < 1800 && behind; case 'sticky': return far < 500 && behind; case 'grapple': return far < 3500 && far > 900 && behind;
      case 'twister': return far < 900; case 'shove': return foe < 1100; case 'swap': return danger && foe > 1500; case 'dash': return s.heldFor > 240 && c.onGround;
    }
    return false;
  }
}

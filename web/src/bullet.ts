// Bullet Ball: one ball, and it's after somebody. Swing (or dodge) as it reaches you and it flies off to hunt someone
// else, faster every time. Miss and you lose a life; the last car left wins. Pure logic over sim state, like the other
// rounds. How the ball bends towards its prey is shared with guests, so their screens show the same flight.
import type { CarState, Input, SimState } from '../sim/openleague-sim.ts';
import type { MapInfo, Zone } from './pieces.ts';
import { inZone } from './pieces.ts';
import type { Nav } from './nav.ts';
import { Driver, type Round, type RoundApi, type RoundHud } from './rounds.ts';

const T = 120, DT = 1 / T, len = (a: number[]) => Math.hypot(a[0], a[1], a[2]), clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const SWING = Math.round(0.38 * T), MISS = Math.round(0.95 * T), TOP = 5600, BULLET_PHYSICS = { ballMaxSpeed: 6000, ballDrag: 0, ballHitForceScale: 0, ballGravityScale: 0, boostUsedPerSecond: 0, demosEnabled: false };
/** How near the ball has to be for a swing to connect. Grows with its speed, so it's about timing, not reflexes alone. */
export const reach = (speed: number) => 260 + speed * 0.09;
/** Who it hunts, and how fast: all a guest needs to fly the ball ahead. */
export interface Hunt { prey: number; speed: number; }
/** One tick of flight: the new velocity. */
export function fly(b: { pos: number[]; vel: number[] }, at: number[], speed: number): [number, number, number] {
  const to = [at[0] - b.pos[0], at[1] - b.pos[1], Math.max(at[2], 30) + 25 - b.pos[2]], d = len(to) || 1, sp = len(b.vel), turn = (2.6 + speed / 480) * DT * (1 + 500 / (d + 150)), dir = [0, 1, 2].map((k) => (sp > 1 ? b.vel[k] / sp : 0) + (to[k] / d) * turn), l = len(dir) || 1;
  return [0, 1, 2].map((k) => (dir[k] / l) * speed) as [number, number, number];
}

export interface BulletOptions { lives: number; roundTime: number; skill: number; drive: number; seed: number; humans: number[]; names: Map<number, string>; home: number[]; radius: number; }
interface Player { id: number; lives: number; kos: number; swing: number; cool: number; flipped: boolean; held: boolean; frozen: number; safe: number; saves: number; }
interface Mind { driver: Driver; hits: number; when: number; spot: number; rest: number; }

export class Bullet implements Round {
  over = false; readonly taken = new Set<number>(); readonly lowerIsBetter = false;
  readonly players = new Map<number, Player>(); private gone: Player[] = []; private minds = new Map<number, Mind>();
  prey = -1; hits = 0; private by = -1; private t = -3 * T; private rest = 0; private stale = 0; private total: number; private solo: boolean;
  private nav: Nav; private map: MapInfo; private zones: Zone[]; private o: BulletOptions; private rnd: number; private cars: CarState[] = []; private api: RoundApi | null = null; private best = 0;
  constructor(nav: Nav, map: MapInfo, zones: Zone[], cars: number[], o: BulletOptions) {
    this.nav = nav; this.map = map; this.zones = zones; this.o = o; this.rnd = (o.seed * 2654435761) >>> 0 || 1; this.total = cars.length; this.solo = o.humans.length === 1;
    for (const id of cars) { this.players.set(id, { id, lives: o.lives, kos: 0, swing: 0, cool: 0, flipped: false, held: false, frozen: 0, safe: 0, saves: 0 }); if (!o.humans.includes(id)) this.mind(id); }
  }
  private mind(id: number) { this.minds.set(id, { driver: new Driver(id, this.nav), hits: -1, when: 0, spot: -1, rest: 0 }); }
  private random() { this.rnd = (Math.imul(this.rnd, 48271) + 11) >>> 0; return (this.rnd >>> 4) / 0x10000000; }
  /** Starts gently, 12% faster with every return, and faster from the start once time is up. */
  get speed() { return Math.min(TOP, (this.t > this.o.roundTime * T ? 2000 : 1150) * 1.12 ** this.hits); }
  get hunt(): Hunt | null { return this.prey >= 0 && !this.rest && this.t >= 0 && !this.over ? { prey: this.prey, speed: this.speed } : null; }
  name(id: number) { return this.o.names.get(id) ?? 'Someone'; }
  goal() { return true; }
  frozen(id?: number) { if (this.over || this.t < 0) return true; const p = id === undefined ? null : this.players.get(id); return !!p && this.t < p.frozen; }
  thaw(id: number) { const p = this.players.get(id); return this.over ? 65535 : this.t < 0 ? -this.t : p && this.t < p.frozen ? p.frozen - this.t : 0; }
  toBot(id: number) { this.o.humans = this.o.humans.filter((h) => h !== id); if (this.players.has(id)) this.mind(id); }
  hud(): RoundHud { return { blackout: null, clock: this.t < 0 ? `Get ready ${Math.ceil(-this.t / T)}` : `${this.hits ? `${this.hits} in a row   ` : ''}${Math.round(this.speed * 0.036)} km/h   ${this.players.size} left` }; }
  standings() { return [...[...this.players.values()].sort((a, b) => b.lives - a.lives || b.kos - a.kos), ...this.gone.slice().reverse()].map((p) => ({ id: p.id, name: this.name(p.id), lives: p.lives, kos: p.kos })); }
  /** The swing, for the player's screen: 1 = ready. */
  ready(id: number) { const p = this.players.get(id); return p ? 1 - clamp(p.cool / MISS) : 0; }

  /** `power` is the swing key. */
  press(c: CarState, i: Input & { power?: boolean }): Input {
    const p = this.players.get(c.id); if (!p) return i; if (this.frozen(c.id)) { p.held = !!i.power; return {}; }
    if (i.power && !p.held) this.swing(p, c); p.held = !!i.power; return i;
  }
  private swing(p: Player, c: CarState) { if (p.cool > 0) return; p.swing = SWING; p.cool = MISS; this.api?.fx?.('freeze', c.body.pos); }

  private pick(from: Player | null, c: CarState | null) { // the car your nose points at, a little rather the near one
    const f = c ? c.body.rot : [1, 0], live = this.cars.filter((q) => q.id !== from?.id && this.players.has(q.id)); if (!live.length) return -1; if (!c) return live[Math.floor(this.random() * live.length)].id;
    const score = (q: CarState) => { const x = q.body.pos[0] - c.body.pos[0], y = q.body.pos[1] - c.body.pos[1], d = Math.hypot(x, y) || 1; return (x * f[0] + y * f[1]) / (d * (Math.hypot(f[0], f[1]) || 1)) - d / 25000 - (this.t < this.players.get(q.id)!.safe ? 3 : 0); };
    return live.reduce((a, b) => (score(b) > score(a) ? b : a)).id;
  }
  private serve(api: RoundApi, wait: number) { this.hits = 0; this.prey = -1; this.by = -1; this.rest = wait; this.stale = 0; api.setBall?.(this.o.home, [0, 0, 0]); }

  tick(cur: SimState, api: RoundApi) {
    this.api = api; this.cars = cur.cars; if (this.over) return; if (this.t === -3 * T) this.serve(api, T); this.t++; if (this.t < 0) { api.setBall?.(this.o.home, [0, 0, 0]); return; }
    if (this.t === this.o.roundTime * T) api.message('Speed up! Every serve starts faster', 2500);
    for (const p of this.players.values()) { if (p.swing > 0) p.swing--; if (p.cool > 0) p.cool--; const c = this.cars.find((q) => q.id === p.id); if (!c) continue; if (c.hasFlipped && !p.flipped) this.swing(p, c); p.flipped = c.hasFlipped; if (this.t < p.frozen && this.t % 6 === 0) api.setCar({ ...c, body: { ...c.body, vel: [0, 0, 0], angVel: [0, 0, 0] } }); }
    for (const p of [...this.players.values()]) { const c = this.cars.find((q) => q.id === p.id), b = c?.body.pos; if (!c || !b) continue; if (b[2] < this.map.killZ || c.isDemoed || api.touching(c) || this.zones.some((k) => k.kind === 'kill' && inZone(k, b[0], b[1], b[2], 30))) { this.out(p, c, null, api); if (this.over) return; } }
    if (this.rest > 0) { if (this.rest % 4 === 0) api.setBall?.(this.o.home, [0, 0, 0]); if (--this.rest) return; this.prey = this.pick(null, null); this.mark(api); return; }
    const c = this.cars.find((q) => q.id === this.prey), p = this.players.get(this.prey); if (!c || !p) { this.prey = this.pick(null, null); this.mark(api); return; }
    const b = cur.ball, v = fly(b, c.body.pos, this.speed), near = (k: number) => len([0, 1, 2].map((q) => c.body.pos[q] - b.pos[q] - v[q] * DT * k)), d = near(0); this.stale++;
    if (p.swing > 0 && d < reach(this.speed)) { this.back(p, c, b.pos, api); return; }
    if (Math.min(near(1), near(0.5)) < this.o.radius + 75) { this.out(p, c, b.pos, api); return; }
    if (this.stale > 6 * T || b.pos[2] < this.map.killZ - 500) { this.stale = 0; api.setBall?.([c.body.pos[0], c.body.pos[1], c.body.pos[2] + 1800], [0, 0, -this.speed]); return; } // stuck behind something: come from above
    api.setBall?.(b.pos, v);
  }
  private mark(api: RoundApi) { if (this.prey >= 0) api.message("It's after you!", 900, this.prey); }
  private back(p: Player, c: CarState, at: number[], api: RoundApi) {
    this.hits++; this.best = Math.max(this.best, this.hits); p.saves++; p.swing = 0; p.cool = Math.round(0.12 * T); this.by = p.id; this.prey = this.pick(p, c); this.stale = 0; const f = c.body.rot, l = Math.hypot(f[0], f[1]) || 1, s = this.speed;
    const pos = [at[0], at[1], Math.max(at[2], c.body.pos[2] + 40)]; api.setBall?.(pos, [(f[0] / l) * s * 0.97, (f[1] / l) * s * 0.97, s * 0.12]); api.fx?.('punch', pos); this.mark(api);
  }
  private out(p: Player, c: CarState, at: number[] | null, api: RoundApi) {
    p.lives--; const by = at ? this.players.get(this.by) : undefined; if (by && by !== p) by.kos++; api.fx?.('shove', c.body.pos); const who = this.name(p.id), kmh = Math.round(this.speed * 0.036);
    const what = at ? (by && by !== p ? `${this.name(by.id)} got ${who} at ${kmh} km/h` : `${who} got hit at ${kmh} km/h`) : `${who} fell off`;
    if (p.lives > 0) {
      api.message(what, 2000); const s = this.zones.filter((z) => z.kind === 'start'), far = s.length ? s[Math.floor(this.random() * s.length)] : null; p.frozen = this.t + Math.round(0.6 * T); p.safe = this.t + 2 * T;
      if (far) { const a = (far.rot * Math.PI) / 180, x = Math.cos(a), y = Math.sin(a); api.setCar({ ...c, isDemoed: false, onGround: true, hasFlipped: false, hasDoubleJumped: false, hasJumped: false, body: { pos: [far.x, far.y, far.z + 20], vel: [0, 0, 0], angVel: [0, 0, 0], rot: [x, y, 0, -y, x, 0, 0, 0, 1] } }); }
    } else { this.players.delete(p.id); this.minds.delete(p.id); this.gone.push(p); api.message(`${what}. ${this.players.size} left`, 2200); if (this.players.size > 1) api.removeCar(p.id); }
    if (at || this.prey === p.id) this.serve(api, Math.round(1.6 * T));
    const me = this.o.humans[0], mine = this.gone.find((q) => q.id === me);
    if (this.players.size <= 1) { const w = [...this.players.values()][0]; this.over = true; this.prey = -1; const won = w && w.id === me; api.end(this.solo ? (won ? 'You win!' : `${this.name(w?.id ?? -1)} wins`) : `${this.name(w?.id ?? -1)} wins`, this.solo && w ? `${(won ? w : mine)?.saves ?? 0} returns, longest rally ${this.best}` : `Longest rally ${this.best}`, this.solo && won ? w.saves : null); }
    else if (this.solo && mine === p) { this.over = true; this.prey = -1; api.end("You're out!", `Place ${this.players.size + 1} of ${this.total}, with ${p.saves} returns`, null); }
  }

  bots(cur: SimState): Map<number, Input & { power?: boolean }> {
    const out = new Map<number, Input & { power?: boolean }>(); if (this.over || this.t < 0) return out;
    for (const [id, m] of this.minds) {
      const c = cur.cars.find((q) => q.id === id), p = this.players.get(id); if (!c || !p) continue; let input: Input & { power?: boolean };
      if (m.driver.arrived && this.t > m.rest) { m.rest = this.t + 60; const n = this.nav.nodes.length; if (n) m.driver.go(c, Math.floor(this.random() * n)); }
      input = m.driver.input(c, this.o.drive * (this.prey === id ? 1 : 0.8), null, this.api);
      if (this.prey === id && !this.rest) {
        const s = this.speed, b = cur.ball, to = [0, 1, 2].map((k) => c.body.pos[k] - b.pos[k]), d = len(to), closing = Math.max(300, (b.vel[0] * to[0] + b.vel[1] * to[1] + b.vel[2] * to[2]) / (d || 1) - (c.body.vel[0] * to[0] + c.body.vel[1] * to[1]) / (d || 1));
        if (m.hits !== this.hits) { // how well they'll time this one: off by more, the faster it comes
          m.hits = this.hits; const slip = (1.05 - this.o.skill) * (0.05 + 0.26 * (s / TOP) ** 1.3 + 0.014 * Math.max(0, this.hits - 12)), g = (this.random() + this.random() + this.random() - 1.5) / 1.5; m.when = 0.12 + g * slip * 2.2;
        }
        const eta = (d - reach(s) * 0.55) / closing; if (eta < m.when && p.cool <= 0 && !p.held) input = { ...input, power: true };
      }
      out.set(id, input);
    } return out;
  }
}

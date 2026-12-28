// What zones do. Pure logic over sim state (no DOM, no three.js), so it runs in Node tests and behaves the
// same for everyone: all timing is in sim ticks.
import type { CarState, SimState } from '../sim/openleague-sim.ts';
import { inZone, type MapInfo, type Zone } from './pieces.ts';

export interface CourseApi {
  setCar(c: CarState): void;
  setBall(pos: number[], vel: number[]): void;
  message(text: string): void;
  goal(team: number): void;
  enter(zone: string, carId: number): void;
}
const BOOST_RECHARGE = 4 * 120, REENTER = 30; // ticks

export const fmtTime = (ticks: number) => {
  const cs = Math.floor((ticks * 100) / 120), m = Math.floor(cs / 6000), s = Math.floor(cs / 100) % 60;
  return `${m}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};

export class Course {
  readonly checkpoints: Zone[];
  readonly starts: Zone[];
  readonly hasFinish: boolean;
  /** Ticks on the clock, or null before the car moves. */
  clock: number | null = null;
  done = false;
  passed = 0;
  splits: number[] = [];
  readonly recharge: number[];
  private inside = new Map<string, boolean>();
  private cool = new Map<string, number>();
  private last: Zone | null = null;
  private zones: Zone[]; private map: MapInfo; private player: number;
  best: number | null;
  onBest: ((ticks: number, splits: number[]) => void) | null = null;

  constructor(zones: Zone[], map: MapInfo, player: number, best: number | null = null) {
    this.zones = zones; this.map = map; this.player = player; this.best = best;
    this.checkpoints = zones.filter((z) => z.kind === 'checkpoint').sort((a, b) => a.order! - b.order!);
    this.starts = zones.filter((z) => z.kind === 'start');
    this.hasFinish = zones.some((z) => z.kind === 'finish');
    this.recharge = zones.map(() => 0);
  }

  get timed() { return this.hasFinish; }

  /** A car standing at a zone, facing its arrow. */
  static carAt(c: CarState, z: Zone, side = 0): CarState {
    const r = (z.rot * Math.PI) / 180, f = [Math.cos(r), Math.sin(r)];
    return { ...c, isDemoed: false, hasJumped: false, hasDoubleJumped: false, hasFlipped: false, onGround: true,
      body: { pos: [z.x - f[1] * side, z.y + f[0] * side, z.z + 20], vel: [0, 0, 0], angVel: [0, 0, 0], rot: [f[0], f[1], 0, -f[1], f[0], 0, 0, 0, 1] } };
  }

  /** Put every car at the start and clear the clock. */
  restart(cur: SimState, api: CourseApi) {
    this.clock = null; this.done = false; this.passed = 0; this.splits = []; this.last = this.starts[0] ?? null;
    this.recharge.fill(0); this.inside.clear(); this.cool.clear();
    if (!this.starts.length) return;
    cur.cars.forEach((c, i) => {
      const s = this.starts[i % this.starts.length], row = Math.floor(i / this.starts.length);
      api.setCar({ ...Course.carAt(c, s, row * 220), boost: 100 });
    });
  }

  /** Back to the last checkpoint (or the start). The clock keeps running. */
  respawn(car: CarState, api: CourseApi) {
    const z = this.last ?? this.starts[0];
    if (!z) return false;
    api.setCar({ ...Course.carAt(car, z), boost: 100 });
    return true;
  }

  /** Call once per tick after the sim steps. */
  tick(cur: SimState, api: CourseApi) {
    for (let i = 0; i < this.recharge.length; i++) if (this.recharge[i] > 0) this.recharge[i]--;
    const me = cur.cars.find((c) => c.id === this.player);
    if (me && this.timed && !this.done) {
      if (this.clock === null) { if (Math.hypot(...me.body.vel) > 60) this.clock = 0; } else this.clock++;
    }
    for (const car of cur.cars) {
      if (car.isDemoed) continue;
      if (car.body.pos[2] < this.map.killZ) { this.respawn(car, api); continue; }
      for (let i = 0; i < this.zones.length; i++) {
        const z = this.zones[i], [x, y, h] = car.body.pos, key = `${i}:${car.id}`;
        const now = inZone(z, x, y, h, 30), was = this.inside.get(key) ?? false;
        this.inside.set(key, now);
        const cool = this.cool.get(key) ?? 0; if (cool > 0) this.cool.set(key, cool - 1);
        if (!now) continue;
        if (z.kind === 'boost') { if (this.recharge[i] === 0 && car.boost < 100) { this.recharge[i] = BOOST_RECHARGE; api.setCar({ ...car, boost: Math.min(100, car.boost + z.power!) }); return; } continue; }
        if (was || cool > 0) continue;
        this.cool.set(key, REENTER);
        if (z.kind === 'kill') { this.respawn(car, api); return; }
        if (z.kind === 'launch') { const v = launchVel(z); api.setCar({ ...car, onGround: false, body: { ...car.body, vel: v } }); return; }
        if (z.kind === 'teleport') { this.teleport(car, z, api); return; }
        if (z.kind === 'trigger') api.enter(z.name, car.id);
        if (car.id !== this.player || this.done) continue;
        if (z.kind === 'checkpoint' && z === this.checkpoints[this.passed]) {
          this.passed++; this.last = z; this.splits.push(this.clock ?? 0);
          api.message(`Checkpoint ${this.passed}/${this.checkpoints.length}${this.clock !== null ? `  ${fmtTime(this.clock)}` : ''}`);
          api.enter(z.name, car.id);
        } else if (z.kind === 'finish') {
          if (this.passed < this.checkpoints.length) { api.message(`${this.checkpoints.length - this.passed} checkpoint${this.checkpoints.length - this.passed > 1 ? 's' : ''} left`); continue; }
          this.done = true;
          const t = this.clock ?? 0, record = this.best === null || t < this.best;
          const old = this.best; if (record) { this.best = t; this.onBest?.(t, this.splits); }
          api.message(`Finished in ${fmtTime(t)}${record ? (old !== null ? `, ${fmtTime(old - t)} faster!` : '  (first time set)') : `  best ${fmtTime(old!)}`}`);
          api.enter(z.name, car.id);
        }
      }
    }
    this.ball(cur, api);
  }

  private ball(cur: SimState, api: CourseApi) {
    if (!this.map.ball) return;
    const [x, y, h] = cur.ball.pos;
    for (let i = 0; i < this.zones.length; i++) {
      const z = this.zones[i]; if (z.kind !== 'goal' && z.kind !== 'launch') continue;
      const key = `${i}:ball`, now = inZone(z, x, y, h), was = this.inside.get(key) ?? false;
      this.inside.set(key, now);
      if (!now || was) continue;
      if (z.kind === 'goal') { api.goal(z.team!); return; }
      api.setBall([...cur.ball.pos], launchVel(z)); return;
    }
  }

  private teleport(car: CarState, z: Zone, api: CourseApi) {
    const i = this.zones.findIndex((q) => q.name === z.target && q !== z), to = this.zones[i];
    if (!to) { api.message(`Teleport has no zone called "${z.target || '?'}"`); return; }
    // Keep speed and attitude, turned by the difference between the two zones
    const d = ((to.rot - z.rot) * Math.PI) / 180, c = Math.cos(d), s = Math.sin(d);
    const turn = (v: number[], k = 0) => [v[k] * c - v[k + 1] * s, v[k] * s + v[k + 1] * c, v[k + 2]];
    const b = car.body, up = Math.max(20, Math.min(b.pos[2] - z.z, to.h));
    this.inside.set(`${i}:${car.id}`, true); this.cool.set(`${i}:${car.id}`, 60); // don't bounce straight back
    api.setCar({ ...car, body: { pos: [to.x, to.y, to.z + up], vel: turn(b.vel) as [number, number, number], angVel: turn(b.angVel) as [number, number, number],
      rot: [...turn(b.rot, 0), ...turn(b.rot, 3), ...turn(b.rot, 6)] as typeof b.rot } });
  }
}

function launchVel(z: Zone): [number, number, number] {
  const r = (z.rot * Math.PI) / 180, a = (z.angle! * Math.PI) / 180, p = z.power!;
  return [Math.cos(r) * Math.cos(a) * p, Math.sin(r) * Math.cos(a) * p, Math.sin(a) * p];
}

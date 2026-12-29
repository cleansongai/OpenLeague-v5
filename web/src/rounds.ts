// Round-based modes: Hide and Seek (with bots that hide, search, chase and run) and MiniGames. Pure logic over
// sim state; all timing in ticks and all choices from a seeded generator, so a round replays the same way.
import type { CarState, Input, SimState } from '../sim/openleague-sim.ts';
import { ballSlots, inZone, type MapInfo, type MiniGameId, type Zone } from './pieces.ts';
import { Nav } from './nav.ts';

export interface RoundApi {
  setCar(c: CarState): void;
  removeCar(id: number): void;
  message(text: string, ms?: number): void;
  /** Fire the n-th ball spawner at a point. */
  throwBall(n: number, at: number[]): void;
  /** The round is over. `score` is what best results are kept on (null = nothing to keep). */
  end(title: string, detail: string, score: number | null): void;
}
export interface RoundHud { clock: string; blackout: string | null; }
export interface Round {
  readonly over: boolean;
  frozen(id: number): boolean;
  bots(cur: SimState): Map<number, Input>;
  tick(cur: SimState, api: RoundApi): void;
  hud(): RoundHud;
  /** A ball went into a goal. Returns true if the round deals with it (no kickoff). */
  goal(): boolean;
  /** Coins already taken, by zone index. */
  readonly taken: Set<number>;
  readonly lowerIsBetter: boolean;
}
const T = 120, clamp = (v: number, a = -1, b = 1) => Math.max(a, Math.min(b, v)), wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const mmss = (t: number) => { const s = Math.max(0, Math.ceil(t / T)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Follows drivable paths; gets itself out of trouble. */
export class Driver {
  path: number[] = []; private stuck = 0; private back = 0; private flat = 0; private side = 1;
  readonly id: number; private nav: Nav;
  constructor(id: number, nav: Nav) { this.id = id; this.nav = nav; }
  go(car: CarState, to: number, avoid?: (n: { x: number; y: number; z: number }) => number) { const p = car.body.pos; this.path = this.nav.path(this.nav.nearest(p[0], p[1], p[2]), to, avoid) ?? []; }
  get arrived() { return this.path.length === 0; }
  /** `direct`: a point to steer straight at when it's in plain sight (chasing). */
  input(car: CarState, speed: number, direct: number[] | null, api: RoundApi | null): Input {
    const b = car.body, [x, y, z] = b.pos, f = b.rot, sp = b.vel[0] * f[0] + b.vel[1] * f[1], N = this.nav.nodes;
    if (f[8] < 0.3 || z < -20000) { // on its side or roof
      if (++this.flat > 150 && api) { const n = this.nav.nearest(x, y, z, 1500); if (n >= 0) { const q = N[n], a = Math.atan2(f[1], f[0]), c = Math.cos(a), s = Math.sin(a); api.setCar({ ...car, body: { pos: [q.x, q.y, q.z + 25], vel: [0, 0, 0], angVel: [0, 0, 0], rot: [c, s, 0, -s, c, 0, 0, 0, 1] } }); } this.flat = 0; }
      return { jump: this.flat % 60 < 8, roll: this.side };
    }
    this.flat = 0;
    let tx: number, ty: number, left = 0;
    if (direct) { [tx, ty] = direct; this.path = []; left = 1e4; }
    else {
      while (this.path.length && Math.hypot(N[this.path[0]].x - x, N[this.path[0]].y - y) < (this.path.length > 1 ? 190 : 110)) this.path.shift();
      if (!this.path.length) return { throttle: Math.abs(sp) > 60 ? -Math.sign(sp) : 0, handbrake: false };
      let k = 0; const here = { x, y, z: z - 17 }; // cut corners as far as the car fits
      while (k + 1 < Math.min(this.path.length, 6) && Math.abs(N[this.path[k + 1]].z - here.z) < 120 && this.nav.fits(here, N[this.path[k + 1]])) k++;
      if (k) this.path.splice(0, k);
      tx = N[this.path[0]].x; ty = N[this.path[0]].y; left = Math.hypot(tx - x, ty - y) + (this.path.length - 1) * 200;
    }
    const err = wrap(Math.atan2(ty - y, tx - x) - Math.atan2(f[1], f[0]));
    if (this.back > 0) { this.back--; return { throttle: -1, steer: clamp(-err * 3) }; }
    this.stuck = Math.abs(sp) < 60 ? this.stuck + 1 : 0;
    if (this.stuck > 70) { this.stuck = 0; this.back = 70; this.side = -this.side; }
    const near = Math.hypot(tx - x, ty - y), want = Math.min(speed, Math.abs(err) > 0.9 ? 450 : Math.abs(err) > 0.4 ? 800 : speed, direct ? 1e4 : 350 + left * 1.1, direct ? 1e4 : 420 + near * 1.6);
    return { throttle: Math.abs(want - sp) < 30 ? 0.05 : clamp((want - sp) / 150), steer: clamp(err * 3), handbrake: Math.abs(err) > 1.7 && sp > 500, boost: want - sp > 500 && Math.abs(err) < 0.25 && want > 1450 };
  }
}

export interface HideOptions { role: 'seek' | 'hide'; hideTime: number; roundTime: number; seekSpeed: number; runSpeed: number; seed: number; }

/** Hide and Seek. One seeker, everyone else hides; a hider is found when the seeker touches them. */
export class HideSeek implements Round {
  phase: 'hide' | 'seek' | 'over' = 'hide';
  readonly taken = new Set<number>(); readonly lowerIsBetter: boolean;
  readonly seeker: number; hiders: Set<number>; private total: number; private left: number; private t = 0;
  private drivers = new Map<number, Driver>(); private spotOf = new Map<number, number>(); private calm = new Map<number, number>();
  readonly spots: number[]; private nav: Nav; private player: number; private o: HideOptions; private rnd: number; private offGround = 0; private api: RoundApi | null = null;
  // the seeker bot's memory
  private seen: Uint32Array; private lastSeen: { at: number[]; t: number } | null = null; private hint = 0;

  constructor(nav: Nav, zones: Zone[], player: number, bots: number[], o: HideOptions) {
    this.nav = nav; this.player = player; this.o = o; this.rnd = (o.seed * 2654435761) >>> 0 || 1;
    this.lowerIsBetter = o.role === 'seek';
    this.seeker = o.role === 'seek' ? player : bots[0];
    this.hiders = new Set(o.role === 'seek' ? bots : [player, ...bots.slice(1)]); this.total = this.hiders.size;
    this.left = o.hideTime * T; this.seen = new Uint32Array(nav.nodes.length);
    for (const b of bots) this.drivers.set(b, new Driver(b, nav));
    const marked = zones.filter((z) => z.kind === 'hide').map((z) => nav.nearest(z.x, z.y, z.z, 500)).filter((n) => n >= 0);
    this.spots = [...new Set(marked)];
    if (this.spots.length < this.total + 2) this.spots.push(...this.findSpots(this.total * 3 + 4));
  }
  private random() { this.rnd = (Math.imul(this.rnd, 48271) + 11) >>> 0; return (this.rnd >>> 4) / 0x10000000; }

  /** Tucked-away places on a map without marked hiding spots: many walls close by, spread out. */
  private findSpots(want: number): number[] {
    const N = this.nav.nodes, scored: [number, number][] = [], stride = Math.max(1, Math.floor(N.length / 700));
    for (let i = 0; i < N.length; i += stride) {
      let hid = 0; for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4; if (this.nav.blocked(N[i].x, N[i].y, N[i].z + 45, N[i].x + Math.cos(a) * 1100, N[i].y + Math.sin(a) * 1100, N[i].z + 45)) hid++; }
      scored.push([hid + this.random() * 1.5, i]);
    }
    scored.sort((a, b) => b[0] - a[0]); const out: number[] = [];
    for (const [, i] of scored) { if (out.length >= want) break; if ([...out, ...this.spots].every((j) => Math.hypot(N[i].x - N[j].x, N[i].y - N[j].y) > 600)) out.push(i); }
    return out;
  }

  get over() { return this.phase === 'over'; }
  frozen(id: number) { return this.phase === 'over' || (this.phase === 'hide' && id === this.seeker); }
  goal() { return false; }
  hud(): RoundHud {
    if (this.phase === 'hide') return { clock: `${this.o.role === 'seek' ? 'Counting' : 'Hide!'} ${mmss(this.left)}`, blackout: this.o.role === 'seek' ? String(Math.ceil(this.left / T)) : null };
    return { clock: `${mmss(this.left)}   ${this.o.role === 'seek' ? `found ${this.total - this.hiders.size}/${this.total}` : `${this.hiders.size} still hidden`}`, blackout: null };
  }

  private pickSpot(id: number, car: CarState, danger: number[] | null): number {
    const N = this.nav.nodes, p = car.body.pos, from = this.nav.nearest(p[0], p[1], p[2]), used = new Set([...this.spotOf].filter(([k]) => k !== id).map(([, v]) => v)); if (from < 0) return -1;
    const d = this.nav.field(from); let best = -1, score = -Infinity;
    for (const s of this.spots) {
      if (used.has(s) || d[s] === Infinity || (danger && s === this.spotOf.get(id))) continue;
      const at = [N[s].x, N[s].y, N[s].z + 17]; let v = this.random() * 1500;
      if (danger) v += Math.min(4000, dist(at, danger)) - d[s] * 0.35 - (this.nav.sees(danger, at) ? 1500 : 0); else if (d[s] > this.o.hideTime * 900) v -= 5000; // must get there in time
      if (v > score) { score = v; best = s; }
    }
    return best;
  }
  private hide(id: number, car: CarState, danger: number[] | null) {
    const s = this.pickSpot(id, car, danger); if (s < 0) return; this.spotOf.set(id, s);
    this.drivers.get(id)!.go(car, s, danger ? (n) => { const q = Math.hypot(n.x - danger[0], n.y - danger[1]); return q < 900 ? (900 - q) * 3 : 0; } : undefined);
  }

  bots(cur: SimState): Map<number, Input> {
    const out = new Map<number, Input>(), seekCar = cur.cars.find((c) => c.id === this.seeker);
    for (const [id, d] of this.drivers) {
      const car = cur.cars.find((c) => c.id === id); if (!car) continue;
      if (this.frozen(id)) { out.set(id, {}); continue; }
      if (id === this.seeker) out.set(id, this.seek(cur, car, d)); else {
        if (!this.spotOf.has(id)) this.hide(id, car, null);
        else if (this.phase === 'seek' && seekCar && this.t % 12 === id % 12 && (this.calm.get(id) ?? 0) < this.t) { // is the seeker onto me?
          const r = dist(car.body.pos, seekCar.body.pos);
          if (r < 420 || (r < 1100 && this.nav.sees(seekCar.body.pos, car.body.pos))) { this.hide(id, car, seekCar.body.pos); this.calm.set(id, this.t + 150); }
        }
        out.set(id, d.input(car, this.phase === 'seek' ? this.o.runSpeed : 1500, null, this.api));
      }
    }
    return out;
  }

  private seek(cur: SimState, car: CarState, d: Driver): Input {
    const p = car.body.pos, f = car.body.rot, N = this.nav.nodes; let prey: CarState | null = null, best = Infinity;
    for (const c of cur.cars) if (this.hiders.has(c.id)) {
      const r = dist(p, c.body.pos), a = Math.abs(wrap(Math.atan2(c.body.pos[1] - p[1], c.body.pos[0] - p[0]) - Math.atan2(f[1], f[0])));
      if (r < best && r < 4000 && (a < 1.05 || r < 350) && this.nav.sees(p, c.body.pos)) { best = r; prey = c; }
    }
    if (this.t % 30 === 0) for (let i = 0; i < N.length; i++) { // remember the ground it has looked at
      const r = Math.hypot(N[i].x - p[0], N[i].y - p[1]); if (r > 1300) continue;
      if (r < 250 || (Math.abs(wrap(Math.atan2(N[i].y - p[1], N[i].x - p[0]) - Math.atan2(f[1], f[0]))) < 1.05 && this.nav.sees(p, [N[i].x, N[i].y, N[i].z + 17]))) this.seen[i] = this.t + 1;
    }
    if (prey) {
      const q = prey.body.pos, lead = Math.min(0.5, best / 2500); this.lastSeen = { at: [...q], t: this.t };
      const n = this.nav.nearest(q[0], q[1], q[2]), aim = [q[0] + prey.body.vel[0] * lead, q[1] + prey.body.vel[1] * lead, q[2]];
      if (this.nav.fits({ x: p[0], y: p[1], z: p[2] - 17 }, { x: q[0], y: q[1], z: Math.max(p[2], q[2]) - 17 }) && n >= 0 && Math.abs(q[2] - p[2]) < 150) return d.input(car, this.o.seekSpeed, aim, this.api);
      if (this.t % 30 === 0 || d.arrived) d.go(car, n);
    } else if (this.lastSeen && this.t - this.lastSeen.t < 6 * T) {
      const q = this.lastSeen.at; if (this.t % 60 === 0 || d.arrived) d.go(car, this.nav.nearest(q[0], q[1], q[2])); if (dist(p, q) < 300) this.lastSeen = null;
    } else if (d.arrived || this.t % 600 === 0) { // go and look where it hasn't for longest, hiding spots first
      this.lastSeen = null; const from = this.nav.nearest(p[0], p[1], p[2]); if (from >= 0) {
        const field = this.nav.field(from); let to = -1, score = -Infinity;
        const consider = (i: number, bonus: number) => { if (field[i] === Infinity || field[i] < 200) return; const v = (this.t - this.seen[i]) * (this.seen[i] ? 0.6 : 1.2) + bonus - field[i] * 0.55 + this.random() * 500; if (v > score) { score = v; to = i; } };
        for (const s of this.spots) consider(s, 1400); for (let k = 0; k < 60; k++) consider(Math.floor(this.random() * N.length), 0);
        if (to >= 0) d.go(car, to);
      }
    }
    return d.input(car, Math.min(this.o.seekSpeed, prey ? 1e4 : 1300), null, this.api);
  }

  tick(cur: SimState, api: RoundApi) {
    this.api = api; if (this.phase === 'over') return;
    this.t++; this.left--;
    if (this.phase === 'hide') { if (this.left <= 0) { this.phase = 'seek'; this.left = this.o.roundTime * T; this.hint = this.t; api.message(this.o.role === 'seek' ? 'Ready or not, here you come!' : 'The seeker is loose!', 2500); } return; }
    const s = cur.cars.find((c) => c.id === this.seeker), used = this.o.roundTime * T - this.left;
    if (s) for (const id of [...this.hiders]) {
      const c = cur.cars.find((q) => q.id === id); if (!c) continue; const a = s.body.pos, b = c.body.pos;
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 165 || Math.abs(a[2] - b[2]) > 130) continue;
      this.hiders.delete(id);
      if (id === this.player) { this.phase = 'over'; api.end('Found!', `You lasted ${mmss(used)}`, used); return; }
      api.removeCar(id); this.drivers.delete(id); this.hint = this.t;
      if (!this.hiders.size) { this.phase = 'over'; api.end('Everyone found!', `${this.total} in ${mmss(used)}`, used); return; }
      api.message(this.o.role === 'seek' ? `Found one! ${this.hiders.size} to go` : `A hider was found. ${this.hiders.size} left, including you`, 2000);
    }
    // No sitting on roofs and walls where nobody can follow
    if (this.hiders.has(this.player)) {
      const c = cur.cars.find((q) => q.id === this.player); if (c) {
        const [x, y, z] = c.body.pos, n = this.nav.nearest(x, y, z, 600), away = n < 0 || z - this.nav.nodes[n].z > 220;
        this.offGround = away ? this.offGround + 1 : 0; if (this.offGround === 2 * T) api.message('Come down! You have 5 seconds to get back to ground a car can reach', 3000);
        if (this.offGround > 7 * T) { this.phase = 'over'; api.end('Out of bounds', 'Hiders have to stay where the seeker can drive', null); return; }
      }
    }
    if (this.o.role === 'seek' && s && this.t - this.hint > 20 * T) { // a nudge when it has gone quiet
      this.hint = this.t; let r = Infinity; for (const c of cur.cars) if (this.hiders.has(c.id)) r = Math.min(r, dist(c.body.pos, s.body.pos));
      api.message(r < 900 ? 'Someone is very close…' : r < 2000 ? 'You hear an engine nearby' : 'It is quiet here. Try further away', 2600);
    }
    if (this.left <= 0) { this.phase = 'over'; if (this.o.role === 'seek') api.end('Time is up', `${this.hiders.size} never found`, null); else api.end('You win!', 'Nobody found you', this.o.roundTime * T); }
  }
}

export interface MiniOptions { game: MiniGameId; roundTime: number; }
export const MINI_GAMES: { id: MiniGameId; name: string; blurb: string }[] = [
  { id: 'coins', name: 'Collect the coins', blurb: 'Grab every coin before the time runs out. Fastest wins.' },
  { id: 'survive', name: 'Survive', blurb: "Don't get hit by a ball and don't fall off. Longest wins." },
  { id: 'goals', name: 'Goal rush', blurb: 'Put as many balls as you can into any goal before the time runs out.' },
];

/** Solo minigames: collect coins, survive the balls, or score as much as possible. */
export class MiniGame implements Round {
  readonly taken = new Set<number>(); readonly lowerIsBetter: boolean; over = false;
  private zones: Zone[]; private map: MapInfo; private player: number; private o: MiniOptions; private clock: number | null = null; private count = 0; readonly coins: number;
  private radii: number[]; private started = false; private next = 240; private shots = 0;
  constructor(zones: Zone[], map: MapInfo, player: number, o: MiniOptions, started = false) {
    this.zones = zones; this.map = map; this.player = player; this.o = o; this.lowerIsBetter = o.game === 'coins'; this.coins = zones.filter((z) => z.kind === 'coin').length;
    this.radii = ballSlots(zones).map((s) => zones[s.zone].ball!.radius); this.started = started;
  }
  frozen() { return this.over; }
  bots() { return new Map<number, Input>(); }
  goal() { if (this.o.game !== 'goals') return false; if (!this.over) this.count++; return true; }
  hud(): RoundHud {
    const t = this.clock ?? 0, L = this.o.roundTime * T;
    return { blackout: null, clock: this.o.game === 'survive' ? `${(t / T).toFixed(1)} s` : this.o.game === 'coins' ? `${mmss(L - t)}   coins ${this.taken.size}/${this.coins}` : `${mmss(L - t)}   goals ${this.count}` };
  }
  tick(cur: SimState, api: RoundApi) {
    if (this.over) return;
    const me = cur.cars.find((c) => c.id === this.player); if (!me) return; const [x, y, z] = me.body.pos;
    if (this.clock === null) { if (this.o.game !== 'survive' && !this.started && Math.hypot(...me.body.vel) < 60) return; this.clock = 0; } // the clock waits for you to move
    this.clock++; const L = this.o.roundTime * T, end = (a: string, b: string, s: number | null) => { this.over = true; api.end(a, b, s); };
    if (this.o.game === 'coins') {
      this.zones.forEach((c, i) => { if (c.kind === 'coin' && !this.taken.has(i) && inZone(c, x, y, z, 60)) this.taken.add(i); });
      if (!this.coins) { end('No coins on this map', 'Add some Coin zones in the editor', null); return; }
      if (this.taken.size === this.coins) { end('All coins!', `${this.coins} in ${(this.clock / T).toFixed(2)} s`, this.clock); return; }
      if (this.clock >= L) end('Time is up', `${this.taken.size} of ${this.coins} coins`, null);
    } else if (this.o.game === 'survive') {
      if (--this.next <= 0) { this.next = Math.max(45, 300 - (this.clock / T) * 4); api.throwBall(++this.shots * 5 + (this.shots >> 2), [x + me.body.vel[0] * 0.6, y + me.body.vel[1] * 0.6]); } // faster and faster
      const hit = cur.balls.some((b, i) => b.active && dist(b.body.pos, me.body.pos) < this.radii[i] + 62), fell = z < this.map.killZ || this.zones.some((k) => k.kind === 'kill' && inZone(k, x, y, z, 30));
      if (hit || fell || me.isDemoed) end(fell ? 'You fell!' : 'You got hit!', `Survived ${(this.clock / T).toFixed(1)} s`, this.clock);
    } else if (this.clock >= L) end('Time is up', `${this.count} goal${this.count === 1 ? '' : 's'}`, this.count);
  }
}

// Custom moves. A move is a set of numbers, not code: a key, when it works, and what it does to the car (a push, a
// brake, a spin...). Presses and holds go through here just before the sim steps, on the host and in a guest's
// prediction alike, so both must stay pure: car state and controls in, car state out.
import type { CarState, Input } from '../sim/openleague-sim.ts';

export interface Move {
  name: string; key: 1 | 2 | 3;
  /** A press does its thing once; a hold does it every tick while the key is down. */
  mode: 'press' | 'hold';
  where: 'any' | 'ground' | 'air';
  /** Which way "forward" is: the car's nose (up and down too), the nose but level, or where the stick points. */
  aim: 'nose' | 'level' | 'stick';
  fwd: number; side: number; up: number;   // uu/s for a press, uu/s² for a hold
  keep: number;                            // how much of the speed it had survives (0-1); for a hold, how hard it brakes
  pitch: number; yaw: number; roll: number; // spin, rad/s
  level: boolean;                          // land it on its wheels
  refill: boolean;                         // gives the dodge back
  cost: number;                            // boost: once, or per second for a hold
  cooldown: number;                        // seconds
  uses: number;                            // times per trip through the air, 0 = no limit
}
export interface MoveSet { jumps: number; dodge: number; bots: boolean; list: Move[]; }

export const NO_MOVES: MoveSet = { jumps: 0, dodge: 1, bots: true, list: [] };
const M = (name: string, m: Partial<Move>): Move => ({ name, key: 1, mode: 'press', where: 'any', aim: 'level', fwd: 0, side: 0, up: 0, keep: 1, pitch: 0, yaw: 0, roll: 0, level: false, refill: false, cost: 0, cooldown: 1, uses: 0, ...m });
/** Starting points. Everything about them can be changed. */
export const MOVE_LIBRARY: { move: Move; blurb: string }[] = [
  { move: M('Dash', { fwd: 1100, aim: 'stick', keep: 0.5, cooldown: 1.5 }), blurb: 'A burst the way you steer' },
  { move: M('Super jump', { where: 'ground', up: 1300, cooldown: 2 }), blurb: 'Straight up, high' },
  { move: M('Ground slam', { where: 'air', up: -2200, keep: 0.4, level: true, cooldown: 1 }), blurb: 'Down, now, on your wheels' },
  { move: M('Air brake', { where: 'air', mode: 'hold', keep: 0.1, up: 650, cooldown: 0 }), blurb: 'Hold to stop in mid-air' },
  { move: M('Hover', { where: 'air', mode: 'hold', up: 700, keep: 0.85, cost: 15, cooldown: 0 }), blurb: 'Hold to float' },
  { move: M('Dodge refill', { where: 'air', refill: true, uses: 1, cooldown: 0.2 }), blurb: 'Get your dodge back' },
  { move: M('Rocket kick', { aim: 'nose', fwd: 1500, cost: 25, cooldown: 1 }), blurb: 'A shove along your nose' },
  { move: M('Tornado', { yaw: 5.5, up: 250, cooldown: 1.5 }), blurb: 'Spin like a top' },
  { move: M('Reverse thrust', { mode: 'hold', aim: 'nose', fwd: -1800, cost: 20, cooldown: 0 }), blurb: 'Hold to boost backwards' },
];
export const lib = (name: string, over: Partial<Move> = {}): Move => ({ ...MOVE_LIBRARY.find((m) => m.move.name === name)!.move, ...over });
export const MOVE_SETS: { name: string; blurb: string; set: MoveSet }[] = [
  { name: 'Standard', blurb: 'No extra moves', set: NO_MOVES },
  { name: 'Ninja', blurb: 'Dash, slam, two more dodges', set: { ...NO_MOVES, jumps: 2, list: [lib('Dash'), lib('Ground slam', { key: 2 })] } },
  { name: 'Flyer', blurb: 'Hover, air brake, rocket kick', set: { ...NO_MOVES, list: [lib('Hover'), lib('Air brake', { key: 2 }), lib('Rocket kick', { key: 3 })] } },
  { name: 'Bouncy', blurb: 'Super jump, five more dodges, all of them stronger', set: { ...NO_MOVES, jumps: 5, dodge: 1.5, list: [lib('Super jump'), lib('Ground slam', { key: 1 })] } },
];
/** What Bullet Ball gives everyone when the map has no moves of its own. */
export const BULLET_MOVES: MoveSet = { ...NO_MOVES, list: [lib('Dash')] };
export const MAX_MOVES = 6;
/** [field, label, min, max, step] for the sliders; also the limits for files from other people. */
export const MOVE_FIELDS = [
  ['fwd', 'Forward', -4000, 4000, 50], ['side', 'Sideways', -4000, 4000, 50], ['up', 'Up', -4000, 4000, 50], ['keep', 'Speed kept', 0, 1, 0.05],
  ['pitch', 'Pitch spin', -5.5, 5.5, 0.5], ['yaw', 'Turn spin', -5.5, 5.5, 0.5], ['roll', 'Roll spin', -5.5, 5.5, 0.5],
  ['cost', 'Boost used', 0, 100, 5], ['cooldown', 'Wait, seconds', 0, 20, 0.1], ['uses', 'Uses per air trip', 0, 9, 1],
] as const;

export function clampMoves(v: unknown): MoveSet {
  const s = (v ?? {}) as Partial<MoveSet>, n = (x: unknown, lo: number, hi: number, d: number) => { const q = Number(x); return x !== null && x !== undefined && Number.isFinite(q) ? Math.max(lo, Math.min(hi, q)) : d; }, one = <T extends string>(x: unknown, of: T[]) => (of.includes(x as T) ? (x as T) : of[0]);
  return {
    jumps: Math.round(n(s.jumps, 0, 9, 0)), dodge: n(s.dodge, 0, 3, 1), bots: s.bots !== false,
    list: (Array.isArray(s.list) ? s.list : []).slice(0, MAX_MOVES).filter((m) => m && typeof m === 'object').map((m) => {
      const out = { ...M('', {}), name: String(m.name ?? '').replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 20) || 'Move', key: Math.round(n(m.key, 1, 3, 1)) as 1, mode: one(m.mode, ['press', 'hold']), where: one(m.where, ['any', 'ground', 'air']), aim: one(m.aim, ['level', 'nose', 'stick']), level: !!m.level, refill: !!m.refill };
      for (const [f, , lo, hi] of MOVE_FIELDS) out[f] = n(m[f], lo, hi, out[f]); out.uses = Math.round(out.uses); return out;
    }),
  };
}
export const hasMoves = (s: MoveSet) => s.jumps > 0 || s.dodge !== 1 || s.list.length > 0;

interface Mem { held: number; jump: boolean; extra: number; air: number; cool: number[]; uses: number[]; }
const T = 120, dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export interface MoveInput extends Input { moves?: number; }

export class Moves {
  readonly set: MoveSet; private mem = new Map<number, Mem>(); private jumps: boolean;
  /** `jumps`: false where the mode counts jumps itself (Knockout). */
  /** Unlimited boost: moves cost nothing. */
  free = false;
  constructor(set: MoveSet, jumps = true) { this.set = set; this.jumps = jumps && set.jumps > 0; }
  private of(id: number) { let m = this.mem.get(id); if (!m) this.mem.set(id, (m = { held: 0, jump: false, extra: this.set.jumps, air: 0, cool: this.set.list.map(() => 0), uses: this.set.list.map(() => 0) })); return m; }
  reset() { this.mem.clear(); }

  /** Before the sim steps. Returns the car if it changed, and the names of moves that just went off. */
  before(c: CarState, i: MoveInput): { car: CarState | null; fired: Move[]; input: MoveInput } {
    const m = this.of(c.id), now = i.moves ?? 0, edge = now & ~m.held, jump = !!i.jump && !m.jump, fired: Move[] = []; m.held = now; m.jump = !!i.jump; let car: CarState | null = null;
    for (let k = 0; k < m.cool.length; k++) if (m.cool[k] > 0) m.cool[k]--;
    if (c.onGround) { m.air = 0; m.extra = this.set.jumps; m.uses.fill(0); } else m.air = Math.min(9999, m.air + 1);
    let input = i; if (c.isDemoed) return { car, fired, input };
    if (this.jumps && jump && !c.onGround && m.air > 3 && m.extra > 0 && (c.hasFlipped || c.hasDoubleJumped || (c.hasJumped && m.air > 165))) { m.extra--; car = { ...c, hasJumped: false, hasFlipped: false, hasDoubleJumped: false }; }
    this.set.list.forEach((v, k) => {
      const bit = 1 << (v.key - 1), hold = v.mode === 'hold', was: CarState = car ?? c, dt = hold ? 1 / T : 1, cost = this.free ? 0 : v.cost * dt;
      if (!((hold ? now : edge) & bit) || m.cool[k] > 0 || (v.where === 'ground' && !c.onGround) || (v.where === 'air' && (c.onGround || m.air < 2)) || (!hold && v.uses && !c.onGround && m.uses[k] >= v.uses) || was.boost < cost) return;
      const R = was.body.rot, flat = Math.hypot(R[0], R[1]), lv = v.aim !== 'nose'; let f = lv ? (flat > 0.05 ? [R[0] / flat, R[1] / flat, 0] : [1, 0, 0]) : [R[0], R[1], R[2]], r = lv ? [-f[1], f[0], 0] : [R[3], R[4], R[5]]; const u = lv ? [0, 0, 1] : [R[6], R[7], R[8]];
      if (v.aim === 'stick') { const a = -(i.pitch ?? 0), b = Math.max(-1, Math.min(1, i.yaw || i.roll || i.steer || 0)), l = Math.hypot(a, b); if (l > 0.3) { const g = [0, 1, 2].map((q) => (f[q] * a + r[q] * b) / l); f = g; r = [-g[1], g[0], 0]; } }
      const keep = hold ? 1 - (1 - v.keep) * 5 * dt : v.keep, vel = [0, 1, 2].map((q) => was.body.vel[q] * keep + (f[q] * v.fwd + r[q] * v.side + u[q] * v.up) * dt) as [number, number, number];
      const body = { ...was.body, vel }, off = vel[2] > 150 && c.onGround && (v.up !== 0 || v.aim === 'nose');
      if (off) body.pos = [body.pos[0] + R[6] * 8, body.pos[1] + R[7] * 8, body.pos[2] + R[8] * 8];
      if (v.pitch || v.yaw || v.roll) { const s = [0, 1, 2].map((q) => -R[q] * v.roll - R[3 + q] * v.pitch + R[6 + q] * v.yaw); body.angVel = s as [number, number, number]; }
      if (v.level && !c.onGround) { const a = flat > 0.05 ? [R[0] / flat, R[1] / flat] : [1, 0]; body.rot = [a[0], a[1], 0, -a[1], a[0], 0, 0, 0, 1]; body.angVel = [0, 0, 0]; }
      car = { ...was, boost: was.boost - cost, body, onGround: off ? false : was.onGround, ...(v.refill ? { hasJumped: false, hasFlipped: false, hasDoubleJumped: false } : {}) };
      if (hold && c.onGround && v.fwd && !i.throttle) input = { ...input, throttle: Math.sign(v.fwd) }; // or the parked car's own brakes would win
      if (!hold) { m.cool[k] = Math.round(v.cooldown * T); if (!c.onGround) m.uses[k]++; fired.push(v); }
    });
    return { car, fired, input };
  }
  /** After the step: a dodge that just started, made stronger or weaker. `was` is the car as it went into the step. */
  after(was: CarState, now: CarState): CarState | null {
    if (this.set.dodge === 1 || was.hasFlipped || !now.hasFlipped) return null; const d = [0, 1, 2].map((k) => now.body.vel[k] - was.body.vel[k]);
    return { ...now, body: { ...now.body, vel: [0, 1, 2].map((k) => was.body.vel[k] + d[k] * this.set.dodge) as [number, number, number] } };
  }
  /** For the player's screen. */
  ready(id: number): number[] { const m = this.of(id); return this.set.list.map((v, k) => (v.uses && m.uses[k] >= v.uses ? 0 : v.cooldown ? 1 - m.cool[k] / Math.round(v.cooldown * T) : 1)); }
  save(id: number): Uint8Array { const m = this.of(id), b = new Uint8Array(2 + m.cool.length * 3); b[0] = m.held | (m.jump ? 8 : 0) | (Math.min(15, m.extra) << 4); b[1] = Math.min(255, m.air); m.cool.forEach((c, k) => { b[2 + k * 3] = c & 255; b[3 + k * 3] = c >> 8; b[4 + k * 3] = m.uses[k]; }); return b; }
  load(id: number, b: Uint8Array) { const m = this.of(id); if (b.length !== 2 + m.cool.length * 3) return; m.held = b[0] & 7; m.jump = !!(b[0] & 8); m.extra = b[0] >> 4; m.air = b[1]; m.cool.forEach((_, k) => { m.cool[k] = b[2 + k * 3] | (b[3 + k * 3] << 8); m.uses[k] = b[4 + k * 3]; }); }

  /** Which keys a bot should press to get somewhere faster, or down again. */
  bot(c: CarState, to: number[]): number {
    if (!this.set.bots) return 0; const m = this.of(c.id), p = c.body.pos, d = [to[0] - p[0], to[1] - p[1], to[2] - p[2]], far = Math.hypot(d[0], d[1]), flat = Math.hypot(c.body.rot[0], c.body.rot[1]) || 1, on = (d[0] * c.body.rot[0] + d[1] * c.body.rot[1]) / ((far || 1) * flat), sp = dot(c.body.vel, [d[0] / (far || 1), d[1] / (far || 1), 0]); let out = 0;
    this.set.list.forEach((v, k) => {
      const bit = 1 << (v.key - 1); if (m.held & bit && v.mode === 'press') return; if (m.cool[k] || (v.where === 'ground' && !c.onGround) || (v.where === 'air' && c.onGround) || (!this.free && c.boost < v.cost)) return;
      if (v.fwd > 300 && Math.abs(v.up) < 400 && v.mode === 'press' && c.onGround && on > 0.985 && far > 900 && far < 4000 && sp > 300 && sp < 1700) out |= bit;
      if (v.up < -500 && !c.onGround && p[2] > 500 && d[2] < -250 && c.body.vel[2] < 100) out |= bit;
      if (v.up > 600 && v.where !== 'air' && v.mode === 'press' && Math.abs(v.fwd) < 300 && c.onGround && far < 350 && d[2] > 550) out |= bit;
    }); return out;
  }
}

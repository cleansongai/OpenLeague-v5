// Map building blocks. Everything here is plain data + maths (no three.js), so the same code builds the
// collision mesh, the visuals and the Node tests: what you see is exactly what you hit.
//
// A map = solid pieces (built-in shapes or imported 3D files) + zones (start, checkpoints, boosts, goals,
// launchers, teleports, kill volumes, script triggers). Pieces can move: they follow a path and/or spin.
import type { Motion } from '../sim/openleague-sim.ts';

export type PieceKind = 'block' | 'ramp' | 'kicker' | 'pillar' | 'wall' | 'curve' | 'ring' | 'tube' | 'halfpipe' | 'sphere' | 'mesh';

export interface Move {
  dx: number; dy: number; dz: number;  // travel from the resting place (uu), there and back
  period: number;                      // seconds for a full there-and-back
  phase: number;                       // 0..1 of a period
  axis: 'x' | 'y' | 'z';               // spin axis in the piece's own frame
  rpm: number;                         // spin speed (turns per minute, negative = other way)
}

export interface Piece {
  kind: PieceKind;
  x: number; y: number; z: number;     // position of the piece's base centre (uu)
  rot: number; pitch: number; roll: number; // degrees; rot turns around the vertical axis
  w: number; l: number; h: number;     // width (x), length (y), height (z) before rotation
  color?: string;                      // #rrggbb
  asset?: string;                      // kind 'mesh': id of the imported file
  ghost?: boolean;                     // visual only, no collision
  move?: Move;
}

export type ZoneKind = 'start' | 'checkpoint' | 'finish' | 'boost' | 'launch' | 'teleport' | 'kill' | 'goal' | 'trigger' | 'ball' | 'ballspawn' | 'hide' | 'coin';

/** Physics and looks of a placed ball. Collision is always a sphere, whatever model it wears. */
export interface BallProps {
  radius: number;    // uu
  mass: number;      // a car is 180
  bounce: number;    // 0 = dead, 1 = keeps its speed
  friction: number;  // grip on surfaces
  drag: number;      // air drag, share of speed lost per second
  maxSpeed: number;  // uu/s
  hit: number;       // extra punch from car hits (1 = normal)
  gravity: number;   // times the map's gravity (0 = floats, negative = falls up)
  color?: string; asset?: string;
}
export const DEFAULT_BALL: BallProps = { radius: 91.25, mass: 30, bounce: 0.6, friction: 0.35, drag: 0.03, maxSpeed: 6000, hit: 1, gravity: 1 };
export const BALL_PRESETS: { id: string; name: string; props: BallProps }[] = [
  { id: 'normal', name: 'Normal', props: { ...DEFAULT_BALL } },
  { id: 'beach', name: 'Beach ball', props: { ...DEFAULT_BALL, radius: 160, mass: 8, bounce: 0.75, drag: 0.35, gravity: 0.45 } },
  { id: 'bowling', name: 'Bowling ball', props: { ...DEFAULT_BALL, radius: 75, mass: 400, bounce: 0.15, friction: 0.6, hit: 0.15 } },
  { id: 'bouncy', name: 'Super bouncy', props: { ...DEFAULT_BALL, radius: 60, mass: 15, bounce: 0.97, drag: 0.01 } },
  { id: 'giant', name: 'Giant', props: { ...DEFAULT_BALL, radius: 350, mass: 120 } },
  { id: 'space', name: 'Zero gravity', props: { ...DEFAULT_BALL, gravity: 0, drag: 0.1 } },
];
export const MAX_BALLS = 64;

export interface Zone {
  kind: ZoneKind;
  name: string;
  x: number; y: number; z: number;     // base centre (uu)
  rot: number;                         // facing direction (degrees, 0 = +x)
  w: number; l: number; h: number;     // across, along the facing direction, up
  order?: number;                      // checkpoint number (they must be driven in order)
  power?: number;                      // launch: uu/s   boost: amount
  angle?: number;                      // launch: degrees above the ground
  target?: string;                     // teleport: name of the zone to come out of
  team?: number;                       // goal: the team that scores when the ball goes in
  ball?: BallProps;                    // ball, ballspawn
  hover?: boolean;                     // ball: hangs in place until something hits it
  every?: number;                      // ballspawn: also spawn on a timer, every N seconds (0 = off)
  max?: number;                        // ballspawn: balls in play at once; the oldest is reused
}

export type GameModeId = 'default' | 'trials' | 'hide' | 'mini';
export type MiniGameId = 'coins' | 'survive' | 'goals';
/** Settings of the round-based modes. They travel with the map. */
export interface Rules {
  role: 'seek' | 'hide';     // hide and seek: what the player does
  hiders: number;            // hide and seek: how many hide (you count when you hide)
  hideTime: number;          // hide and seek: seconds to hide
  roundTime: number;         // seconds on the clock
  game: MiniGameId;          // minigame: which one
}
export const DEFAULT_RULES: Rules = { role: 'seek', hiders: 4, hideTime: 15, roundTime: 120, game: 'coins' };
export const GAME_MODES: { id: GameModeId; name: string; color: string; blurb: string; needs: string }[] = [
  { id: 'default', name: 'Default', color: '#60a5fa', blurb: 'Just the arena and a ball. Freeplay, or a match against bots.', needs: 'Nothing extra needed.' },
  { id: 'trials', name: 'Time Trials', color: '#facc15', blurb: 'Race the clock and your own ghost through the checkpoints.', needs: 'Needs a Start and a Finish. Checkpoints go in between, in number order.' },
  { id: 'hide', name: 'Hide and Seek', color: '#a3e635', blurb: 'Hunt down hiding bots, or hide while one hunts you.', needs: 'Works on any map with ground to drive on. Hiding spots tell bots where to go; without them they find their own.' },
  { id: 'mini', name: 'MiniGame', color: '#f472b6', blurb: 'Quick solo challenges: coins, dodging, goal rush.', needs: 'Coins needs Coin zones, Survive needs Ball spawners, Goal rush needs balls and Goals.' },
];
export interface MapInfo { base: 'arena' | 'open'; sky: 'night' | 'day' | 'sunset'; killZ: number; ball: boolean; ballAsset?: string; mode: GameModeId; rules: Rules; }
export const DEFAULT_MAP: MapInfo = { base: 'arena', sky: 'night', killZ: -3000, ball: true, mode: 'default', rules: DEFAULT_RULES };

export const PIECE_KINDS: { kind: PieceKind; name: string; w: number; l: number; h: number; help: string }[] = [
  { kind: 'block', name: 'Block', w: 600, l: 600, h: 300, help: 'A solid box. Use it for floors, platforms, steps and buildings.' },
  { kind: 'ramp', name: 'Ramp', w: 800, l: 1200, h: 400, help: 'A straight slope that rises along its length. Join it to a deck to change height.' },
  { kind: 'kicker', name: 'Kicker', w: 900, l: 500, h: 150, help: 'A short, low ramp for popping the car into the air at speed.' },
  { kind: 'curve', name: 'Quarter pipe', w: 1400, l: 900, h: 900, help: 'Curves from flat to vertical, so you can drive off the floor and up a wall.' },
  { kind: 'halfpipe', name: 'Half pipe', w: 1400, l: 1600, h: 700, help: 'A U-shaped channel, open at both ends. Carve up either side.' },
  { kind: 'ring', name: 'Ring', w: 800, l: 120, h: 800, help: 'A hoop to fly or drive through. Lower it until the bottom edge is under the road.' },
  { kind: 'tube', name: 'Tube', w: 900, l: 1800, h: 900, help: 'A closed round tunnel. With enough speed you can drive all the way around the inside.' },
  { kind: 'pillar', name: 'Pillar', w: 300, l: 300, h: 1200, help: 'A round column: an obstacle to weave past. Make it wide and flat for a round platform.' },
  { kind: 'wall', name: 'Wall', w: 1600, l: 120, h: 500, help: 'A thin upright slab for barriers, chicanes and guard rails.' },
  { kind: 'sphere', name: 'Dome', w: 800, l: 800, h: 400, help: 'A smooth round bump. Lower the height for a gentle mound.' },
];
export const ZONE_KINDS: { kind: ZoneKind; name: string; color: string; w: number; l: number; h: number; help: string }[] = [
  { kind: 'start', name: 'Start', color: '#4ade80', w: 200, l: 200, h: 150, help: 'Cars spawn here, facing the arrow.' },
  { kind: 'checkpoint', name: 'Checkpoint', color: '#38bdf8', w: 900, l: 150, h: 700, help: 'Drive through in number order. Reset brings you back to the last one.' },
  { kind: 'finish', name: 'Finish', color: '#facc15', w: 900, l: 150, h: 700, help: 'Stops the clock once every checkpoint is done.' },
  { kind: 'boost', name: 'Boost', color: '#fb923c', w: 200, l: 200, h: 160, help: 'Gives boost, then recharges for 4 s.' },
  { kind: 'launch', name: 'Launcher', color: '#f472b6', w: 500, l: 400, h: 200, help: 'Throws cars and the ball along the arrow.' },
  { kind: 'teleport', name: 'Teleport', color: '#a78bfa', w: 600, l: 150, h: 600, help: 'Sends you to the zone named as its target, keeping your speed.' },
  { kind: 'kill', name: 'Reset volume', color: '#f87171', w: 2000, l: 2000, h: 200, help: 'Touching it sends you back to the last checkpoint.' },
  { kind: 'goal', name: 'Goal', color: '#ffffff', w: 1800, l: 500, h: 640, help: 'The ball going in scores for the chosen team.' },
  { kind: 'ball', name: 'Ball', color: '#e2e8f0', w: 182, l: 182, h: 182, help: 'A ball with its own size, weight, bounce and look. It returns here on reset or if it falls off the map.' },
  { kind: 'ballspawn', name: 'Ball spawner', color: '#2dd4bf', w: 400, l: 400, h: 200, help: 'Drops or fires a new ball when a car drives in, when another zone is entered, or on a timer.' },
  { kind: 'coin', name: 'Coin', color: '#fde047', w: 140, l: 140, h: 160, help: 'Collected by driving through it in the Collect the coins minigame.' },
  { kind: 'hide', name: 'Hiding spot', color: '#a3e635', w: 220, l: 220, h: 140, help: 'Hide and Seek: bots hide here. Only visible in the editor.' },
  { kind: 'trigger', name: 'Script trigger', color: '#94a3b8', w: 600, l: 600, h: 400, help: 'Calls on_enter(name, car_id) in the mode script.' },
];
export const zoneStyle = (k: ZoneKind) => ZONE_KINDS.find((z) => z.kind === k)!;

type V = [number, number, number];
const TAU = Math.PI * 2;
function quad(out: number[], a: V, b: V, c: V, d: V) { out.push(...a, ...b, ...c, ...a, ...c, ...d); }
function tri(out: number[], a: V, b: V, c: V) { out.push(...a, ...b, ...c); }
function box(o: number[], x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
  const v: V[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  for (const [a, b, c, d] of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) quad(o, v[a], v[b], v[c], v[d]);
}
/** Extrude a closed 2D strip (inner/outer point pairs) along an axis: used by curves, pipes and rings. */
function shell(o: number[], inner: [number, number][], outer: [number, number][], at: (p: [number, number], t: number) => V, closed: boolean) {
  const n = inner.length, m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % n;
    quad(o, at(inner[i], 0), at(inner[j], 0), at(inner[j], 1), at(inner[i], 1));
    quad(o, at(outer[j], 0), at(outer[i], 0), at(outer[i], 1), at(outer[j], 1));
    quad(o, at(inner[j], 0), at(inner[i], 0), at(outer[i], 0), at(outer[j], 0));
    quad(o, at(inner[i], 1), at(inner[j], 1), at(outer[j], 1), at(outer[i], 1));
  }
  if (!closed) for (const i of [0, n - 1]) quad(o, at(inner[i], 0), at(inner[i], 1), at(outer[i], 1), at(outer[i], 0));
}

/** Triangles around the base centre (0,0,0), z from 0 up, before rotation. */
export function localTriangles(p: Piece): number[] {
  const o: number[] = [];
  const hw = p.w / 2, hl = p.l / 2, h = p.h;
  switch (p.kind) {
    case 'mesh': return o; // supplied by the asset store
    case 'ramp': case 'kicker': {
      const a: V = [-hw, -hl, 0], b: V = [hw, -hl, 0], c: V = [hw, hl, 0], d: V = [-hw, hl, 0], e: V = [-hw, hl, h], f: V = [hw, hl, h];
      quad(o, a, b, f, e); quad(o, d, c, b, a); quad(o, c, d, e, f); tri(o, a, e, d); tri(o, b, c, f);
      return o;
    }
    case 'pillar': {
      const n = 20;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * TAU, a1 = ((i + 1) / n) * TAU;
        const p0: V = [Math.cos(a0) * hw, Math.sin(a0) * hl, 0], p1: V = [Math.cos(a1) * hw, Math.sin(a1) * hl, 0];
        quad(o, p0, p1, [p1[0], p1[1], h], [p0[0], p0[1], h]);
        tri(o, [0, 0, h], [p0[0], p0[1], h], [p1[0], p1[1], h]); tri(o, [0, 0, 0], p1, p0);
      }
      return o;
    }
    case 'curve': { // quarter pipe rising along +y: flat at -l/2, vertical at +l/2
      const n = 20, inner: [number, number][] = [], outer: [number, number][] = [];
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI / 2;
        inner.push([-hl + Math.sin(a) * p.l, h - Math.cos(a) * h]); outer.push([-hl + Math.sin(a) * (p.l + 40), h - Math.cos(a) * (h + 40)]);
      }
      shell(o, inner, outer, ([y, z], t) => [t ? hw : -hw, y, z], false);
      return o;
    }
    case 'halfpipe': {
      const n = 32, inner: [number, number][] = [], outer: [number, number][] = [];
      for (let i = 0; i <= n; i++) {
        const a = Math.PI + (i / n) * Math.PI;
        inner.push([Math.cos(a) * hw, h + Math.sin(a) * h]); outer.push([Math.cos(a) * (hw + 40), h + Math.sin(a) * (h + 40)]);
      }
      shell(o, inner, outer, ([x, z], t) => [x, t ? hl : -hl, z], false);
      return o;
    }
    case 'tube': {
      const n = 32, inner: [number, number][] = [], outer: [number, number][] = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU - Math.PI / 2;
        inner.push([Math.cos(a) * hw, h / 2 + Math.sin(a) * h / 2]); outer.push([Math.cos(a) * (hw + 40), h / 2 + Math.sin(a) * (h / 2 + 40)]);
      }
      shell(o, inner, outer, ([x, z], t) => [x, t ? hl : -hl, z], true);
      return o;
    }
    case 'ring': { // torus standing up; the hole faces along y; l = thickness
      const n = 36, m = 10, r = p.l / 2;
      const pt = (i: number, j: number): V => {
        const a = (i / n) * TAU, b = (j / m) * TAU, k = 1 - r / hw + (r / hw) * Math.cos(b), kz = 1 - 2 * r / h + (2 * r / h) * Math.cos(b);
        return [Math.cos(a) * hw * k, Math.sin(b) * r, h / 2 + Math.sin(a) * (h / 2) * kz];
      };
      for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) quad(o, pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1));
      return o;
    }
    case 'sphere': {
      const n = 28, m = 9;
      const pt = (i: number, j: number): V => { const a = (i / n) * TAU, b = (j / m) * Math.PI / 2; return [Math.cos(a) * Math.cos(b) * hw, Math.sin(a) * Math.cos(b) * hl, Math.sin(b) * h]; };
      for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { if (j < m - 1) quad(o, pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)); else tri(o, pt(i, j), pt(i + 1, j), [0, 0, h]); }
      for (let i = 0; i < n; i++) tri(o, [0, 0, 0], pt(i + 1, 0), pt(i, 0));
      return o;
    }
    default: box(o, -hw, -hl, 0, hw, hl, h); return o;
  }
}

/** 3x3 rotation (row-major, sim axes): roll about y, then pitch about x, then rot about z. */
export function rotation(p: { rot: number; pitch?: number; roll?: number }): number[] {
  const d = Math.PI / 180, cz = Math.cos(p.rot * d), sz = Math.sin(p.rot * d);
  const cx = Math.cos((p.pitch ?? 0) * d), sx = Math.sin((p.pitch ?? 0) * d), cy = Math.cos((p.roll ?? 0) * d), sy = Math.sin((p.roll ?? 0) * d);
  // Rz * Rx * Ry
  return [cz * cy - sz * sx * sy, -sz * cx, cz * sy + sz * sx * cy,
    sz * cy + cz * sx * sy, cz * cx, sz * sy - cz * sx * cy,
    -cx * sy, sx, cx * cy];
}
/** Inverse of rotation(): matrix -> { rot, pitch, roll } in degrees. */
export function anglesOf(m: number[]) {
  const d = 180 / Math.PI, pitch = Math.asin(Math.max(-1, Math.min(1, m[7])));
  if (Math.abs(m[7]) > 0.99999) return { rot: Math.atan2(m[3], m[0]) * d, pitch: pitch * d, roll: 0 };
  return { rot: Math.atan2(-m[1], m[4]) * d, pitch: pitch * d, roll: Math.atan2(-m[6], m[8]) * d };
}

function rotate(src: ArrayLike<number>, m: number[], ox: number, oy: number, oz: number): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i], y = src[i + 1], z = src[i + 2];
    out[i] = ox + m[0] * x + m[1] * y + m[2] * z; out[i + 1] = oy + m[3] * x + m[4] * y + m[5] * z; out[i + 2] = oz + m[6] * x + m[7] * y + m[8] * z;
  }
  return out;
}

/** Looks up an imported file's triangles (sim axes, uu, base centre at 0, unit scale). */
export type AssetLookup = (id: string) => { tris: Float32Array; size: [number, number, number] } | null;

/** Rotated triangles around the piece's own position (what a mover needs). */
export function orientedTriangles(p: Piece, assets: AssetLookup = () => null): Float32Array {
  let src: ArrayLike<number> = localTriangles(p);
  if (p.kind === 'mesh') {
    const a = p.asset ? assets(p.asset) : null;
    if (!a) return new Float32Array(0);
    const sx = p.w / (a.size[0] || 1), sy = p.l / (a.size[1] || 1), sz = p.h / (a.size[2] || 1), t = new Float32Array(a.tris.length);
    for (let i = 0; i < t.length; i += 3) { t[i] = a.tris[i] * sx; t[i + 1] = a.tris[i + 1] * sy; t[i + 2] = a.tris[i + 2] * sz; }
    src = t;
  }
  return rotate(src, rotation(p), 0, 0, 0);
}
export function pieceTriangles(p: Piece, assets?: AssetLookup): Float32Array {
  const t = orientedTriangles(p, assets);
  for (let i = 0; i < t.length; i += 3) { t[i] += p.x; t[i + 1] += p.y; t[i + 2] += p.z; }
  return t;
}

export const isMoving = (p: Piece) => !!p.move && ((p.move.period > 0 && (p.move.dx !== 0 || p.move.dy !== 0 || p.move.dz !== 0)) || p.move.rpm !== 0);

/** The sim's motion record for a moving piece. */
export function motionOf(p: Piece): Motion {
  const m = p.move!, travels = m.period > 0 && (m.dx !== 0 || m.dy !== 0 || m.dz !== 0), R = rotation(p), k = { x: 0, y: 1, z: 2 }[m.axis];
  const period = travels ? Math.max(12, Math.round(m.period * 120)) : 0;
  return {
    origin: [p.x, p.y, p.z], travel: travels ? [m.dx, m.dy, m.dz] : [0, 0, 0], axis: [R[k], R[3 + k], R[6 + k]],
    travelPeriod: period, travelPhase: Math.round(m.phase * period), spinPeriod: m.rpm ? Math.sign(m.rpm) * Math.max(12, Math.round(7200 / Math.abs(m.rpm))) : 0,
  };
}
/** Where a mover is at a (fractional) tick, for drawing. Mirrors MoverPose() in the sim. */
export function motionPose(m: Motion, tick: number): { offset: V; angle: number } {
  const s = m.travelPeriod ? 0.5 - 0.5 * Math.cos((TAU * ((tick + m.travelPhase) % m.travelPeriod)) / m.travelPeriod) : 0;
  const a = m.spinPeriod ? (TAU * (tick % Math.abs(m.spinPeriod))) / m.spinPeriod : 0;
  return { offset: [m.travel[0] * s, m.travel[1] * s, m.travel[2] * s], angle: a };
}

/** Point -> zone frame: [across, along, up], and whether it's inside (grown by `pad`). */
export function inZone(z: Zone, x: number, y: number, h: number, pad = 0) {
  const r = (z.rot * Math.PI) / 180, dx = x - z.x, dy = y - z.y, along = dx * Math.cos(r) + dy * Math.sin(r), across = -dx * Math.sin(r) + dy * Math.cos(r);
  return Math.abs(across) <= z.w / 2 + pad && Math.abs(along) <= z.l / 2 + pad && h >= z.z - pad && h <= z.z + z.h + pad;
}

const num = (v: unknown, lo: number, hi: number, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const turn = (v: unknown) => ((num(v, -36000, 36000) % 360) + 360) % 360;
const color = (c: unknown) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : undefined);
export const MAP_LIMIT = 18000;

export function clampPiece(p: Partial<Piece>): Piece {
  const kinds = new Set<string>([...PIECE_KINDS.map((k) => k.kind), 'mesh']);
  const kind = (kinds.has(String(p.kind)) ? p.kind : 'block') as PieceKind, big = kind === 'mesh' ? 36000 : 12000;
  const out: Piece = {
    kind, x: num(p.x, -MAP_LIMIT, MAP_LIMIT), y: num(p.y, -MAP_LIMIT, MAP_LIMIT), z: num(p.z, -MAP_LIMIT, MAP_LIMIT),
    rot: turn(p.rot), pitch: turn(p.pitch), roll: turn(p.roll), w: num(p.w, 10, big, 100), l: num(p.l, 10, big, 100), h: num(p.h, 10, big, 100),
  };
  const c = color(p.color); if (c) out.color = c;
  if (kind === 'mesh') out.asset = String(p.asset ?? '').slice(0, 80);
  if (p.ghost) out.ghost = true;
  if (p.move) {
    const m = p.move;
    out.move = { dx: num(m.dx, -8000, 8000), dy: num(m.dy, -8000, 8000), dz: num(m.dz, -8000, 8000), period: num(m.period, 0, 120), phase: num(m.phase, 0, 1),
      axis: m.axis === 'x' || m.axis === 'y' ? m.axis : 'z', rpm: num(m.rpm, -120, 120) };
  }
  return out;
}
export function clampBall(b: Partial<BallProps> | undefined): BallProps {
  const d = DEFAULT_BALL, r2 = (v: number) => Math.round(v * 1000) / 1000;
  const out: BallProps = { radius: r2(num(b?.radius, 15, 500, d.radius)), mass: r2(num(b?.mass, 0.5, 5000, d.mass)), bounce: r2(num(b?.bounce, 0, 1.5, d.bounce)), friction: r2(num(b?.friction, 0, 5, d.friction)),
    drag: r2(num(b?.drag, 0, 0.99, d.drag)), maxSpeed: r2(num(b?.maxSpeed, 100, 20000, d.maxSpeed)), hit: r2(num(b?.hit, 0, 20, d.hit)), gravity: r2(num(b?.gravity, -3, 5, d.gravity)) };
  const c = color(b?.color); if (c) out.color = c;
  if (b?.asset) out.asset = String(b.asset).slice(0, 80);
  return out;
}
export function clampZone(z: Partial<Zone>): Zone {
  const k = ZONE_KINDS.find((q) => q.kind === z.kind) ?? ZONE_KINDS[ZONE_KINDS.length - 1];
  const out: Zone = { kind: k.kind, name: String(z.name ?? k.name).slice(0, 40), x: num(z.x, -MAP_LIMIT, MAP_LIMIT), y: num(z.y, -MAP_LIMIT, MAP_LIMIT), z: num(z.z, -MAP_LIMIT, MAP_LIMIT),
    rot: turn(z.rot), w: num(z.w, 20, 20000, k.w), l: num(z.l, 20, 20000, k.l), h: num(z.h, 20, 20000, k.h) };
  if (k.kind === 'checkpoint') out.order = Math.round(num(z.order, 1, 999, 1));
  if (k.kind === 'boost') out.power = num(z.power, 0, 100, 100);
  if (k.kind === 'launch') { out.power = num(z.power, 0, 6000, 1800); out.angle = num(z.angle, -90, 90, 45); }
  if (k.kind === 'teleport') out.target = String(z.target ?? '').slice(0, 40);
  if (k.kind === 'goal') out.team = z.team === 1 ? 1 : 0;
  if (k.kind === 'ball') { out.ball = clampBall(z.ball); out.w = out.l = out.h = out.ball.radius * 2; if (z.hover) out.hover = true; }
  if (k.kind === 'ballspawn') {
    out.ball = clampBall(z.ball); out.target = String(z.target ?? '').slice(0, 40); out.every = num(z.every, 0, 600, 0); out.max = Math.round(num(z.max, 1, 16, 3));
    out.power = num(z.power, 0, 6000, 0); out.angle = num(z.angle, -90, 90, 45);
  }
  return out;
}
export function clampRules(r: Partial<Rules> | undefined): Rules {
  const d = DEFAULT_RULES, int = (v: unknown, lo: number, hi: number, x: number) => Math.round(num(v, lo, hi, x));
  return { role: r?.role === 'hide' ? 'hide' : 'seek', hiders: int(r?.hiders, 1, 7, d.hiders), hideTime: int(r?.hideTime, 3, 120, d.hideTime), roundTime: int(r?.roundTime, 10, 1800, d.roundTime),
    game: r?.game === 'survive' || r?.game === 'goals' ? r.game : 'coins' };
}
/** `zones`: maps made before modes existed count as time trials when they have a finish line. */
export function clampMap(m: Partial<MapInfo> | undefined, zones: { kind?: string }[] = []): MapInfo {
  const mode = GAME_MODES.some((g) => g.id === m?.mode) ? m!.mode! : zones.some((z) => z.kind === 'finish') ? 'trials' : 'default';
  return { mode, rules: clampRules(m?.rules), base: m?.base === 'open' ? 'open' : 'arena', sky: m?.sky === 'day' || m?.sky === 'sunset' ? m.sky : 'night',
    killZ: num(m?.killZ, -MAP_LIMIT, MAP_LIMIT, -3000), ball: m?.ball !== false,
    ...(m?.ballAsset ? { ballAsset: String(m.ballAsset).slice(0, 80) } : {}) };
}

/** The pool of extra balls a map needs: one per placed ball, `max` per spawner (64 in all). */
export function ballSlots(zones: Zone[]): { zone: number; spawned: boolean }[] {
  const out: { zone: number; spawned: boolean }[] = [];
  zones.forEach((z, i) => { if (z.kind === 'ball') out.push({ zone: i, spawned: false }); });
  zones.forEach((z, i) => { if (z.kind === 'ballspawn') for (let k = 0; k < z.max!; k++) out.push({ zone: i, spawned: true }); });
  return out.slice(0, MAX_BALLS);
}
/** Where a zone's ball starts (its centre): a placed ball where it's drawn, a spawner's just above its volume. */
export const ballHome = (z: Zone): [number, number, number] => [z.x, z.y, z.kind === 'ball' ? z.z + z.ball!.radius : z.z + z.h + z.ball!.radius];

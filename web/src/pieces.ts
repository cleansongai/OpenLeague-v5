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

export type ZoneKind = 'start' | 'checkpoint' | 'finish' | 'boost' | 'launch' | 'teleport' | 'kill' | 'goal' | 'trigger';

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
}

export interface MapInfo { base: 'arena' | 'open'; sky: 'night' | 'day' | 'sunset'; killZ: number; ball: boolean; }
export const DEFAULT_MAP: MapInfo = { base: 'arena', sky: 'night', killZ: -3000, ball: true };

export const PIECE_KINDS: { kind: PieceKind; name: string; w: number; l: number; h: number }[] = [
  { kind: 'block', name: 'Block', w: 600, l: 600, h: 300 },
  { kind: 'ramp', name: 'Ramp', w: 800, l: 1200, h: 400 },
  { kind: 'kicker', name: 'Kicker', w: 900, l: 500, h: 150 },
  { kind: 'curve', name: 'Quarter pipe', w: 1400, l: 900, h: 900 },
  { kind: 'halfpipe', name: 'Half pipe', w: 1400, l: 1600, h: 700 },
  { kind: 'ring', name: 'Ring', w: 800, l: 120, h: 800 },
  { kind: 'tube', name: 'Tube', w: 900, l: 1800, h: 900 },
  { kind: 'pillar', name: 'Pillar', w: 300, l: 300, h: 1200 },
  { kind: 'wall', name: 'Wall', w: 1600, l: 120, h: 500 },
  { kind: 'sphere', name: 'Dome', w: 800, l: 800, h: 400 },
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
export function clampZone(z: Partial<Zone>): Zone {
  const k = ZONE_KINDS.find((q) => q.kind === z.kind) ?? ZONE_KINDS[ZONE_KINDS.length - 1];
  const out: Zone = { kind: k.kind, name: String(z.name ?? k.name).slice(0, 40), x: num(z.x, -MAP_LIMIT, MAP_LIMIT), y: num(z.y, -MAP_LIMIT, MAP_LIMIT), z: num(z.z, -MAP_LIMIT, MAP_LIMIT),
    rot: turn(z.rot), w: num(z.w, 20, 20000, k.w), l: num(z.l, 20, 20000, k.l), h: num(z.h, 20, 20000, k.h) };
  if (k.kind === 'checkpoint') out.order = Math.round(num(z.order, 1, 999, 1));
  if (k.kind === 'boost') out.power = num(z.power, 0, 100, 100);
  if (k.kind === 'launch') { out.power = num(z.power, 0, 6000, 1800); out.angle = num(z.angle, -90, 90, 45); }
  if (k.kind === 'teleport') out.target = String(z.target ?? '').slice(0, 40);
  if (k.kind === 'goal') out.team = z.team === 1 ? 1 : 0;
  return out;
}
export function clampMap(m: Partial<MapInfo> | undefined): MapInfo {
  return { base: m?.base === 'open' ? 'open' : 'arena', sky: m?.sky === 'day' || m?.sky === 'sunset' ? m.sky : 'night',
    killZ: num(m?.killZ, -MAP_LIMIT, MAP_LIMIT, -3000), ball: m?.ball !== false };
}

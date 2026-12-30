// The stadium as separate parts, so it can be edited like any other map. The shapes match the built-in arena
// (sim/rocketsim/arena_gen.cpp) face for face; web/sim/stadium_test.ts checks that.
import type { Piece, Zone } from './pieces.ts';

export type StadiumPart = 'floor' | 'ceiling' | 'side' | 'corner' | 'end' | 'goal';
const X = 4096, Y = 5120, H = 2048, C = 8064, GW = 892.755, GH = 642.775, BACK = 5990, R = 256, STEPS = 8;
const SIDE = 2 * (C - X), END = 2 * (C - Y), CORNER = (X - (C - Y)) * Math.SQRT2, T = Math.tan(Math.PI / 8); // every turn of the outline is 45°
/** Natural size of each part, and its name. */
export const STADIUM_PARTS: Record<StadiumPart, { name: string; w: number; l: number; h: number }> = {
  floor: { name: 'Pitch floor', w: 2 * X, l: 2 * BACK, h: 60 }, ceiling: { name: 'Ceiling', w: 2 * X, l: 2 * Y, h: 20 },
  side: { name: 'Side wall', w: SIDE, l: R, h: H }, corner: { name: 'Corner wall', w: CORNER, l: R, h: H }, end: { name: 'End wall', w: END, l: R, h: H }, goal: { name: 'Goal box', w: 2 * GW, l: BACK - Y, h: GH },
};
type V = [number, number, number];
const cache = new Map<StadiumPart, Float32Array>();
/** Triangles of a part at its natural size. Its base centre is the origin, walls have the outside at +y, faces look inwards. */
export function stadiumTriangles(part: StadiumPart): Float32Array {
  const have = cache.get(part); if (have) return have;
  const o: number[] = [], P = STADIUM_PARTS[part];
  const quad = (a: V, b: V, c: V, d: V, eye: V) => { // turned to face `eye`
    for (const [p, q, r] of [[a, b, c], [a, c, d]]) {
      const u = q.map((v, i) => v - p[i]), v = r.map((w, i) => w - p[i]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      if (Math.hypot(...n) < 1e-3) continue; const s = n[0] * (eye[0] - p[0]) + n[1] * (eye[1] - p[1]) + n[2] * (eye[2] - p[2]); o.push(...p, ...(s >= 0 ? [...q, ...r] : [...r, ...q]));
    }
  };
  if (part === 'floor') {
    const x = P.w / 2, y = P.l / 2, h = P.h, v: V[] = [[-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0], [-x, -y, h], [x, -y, h], [x, y, h], [-x, y, h]];
    for (const [a, b, c, d] of [[4, 5, 6, 7], [0, 3, 2, 1], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) { const m = [0, 1, 2].map((i) => (v[a][i] + v[c][i]) / 2), eye = m.map((q, i) => q + (q - [0, 0, h / 2][i]) * 2) as V; quad(v[a], v[b], v[c], v[d], eye); }
  } else if (part === 'ceiling') {
    const e: V = [0, 0, -9999], a = SIDE / 2, b = END / 2;
    quad([-X, -a, 0], [X, -a, 0], [X, a, 0], [-X, a, 0], e); for (const s of [-1, 1]) quad([-X, s * a, 0], [X, s * a, 0], [b, s * Y, 0], [-b, s * Y, 0], e);
  } else if (part === 'goal') {
    const y = P.l / 2, e: V = [0, 0, GH / 2];
    for (const x of [-GW, GW]) quad([x, -y, 0], [x, y, 0], [x, y, GH], [x, -y, GH], e);
    quad([-GW, -y, GH], [GW, -y, GH], [GW, y, GH], [-GW, y, GH], e); quad([-GW, y, 0], [GW, y, 0], [GW, y, GH], [-GW, y, GH], e);
  } else {
    const hw = P.w / 2, e: V = [0, -9999, H / 2], out = R / 2, at = (k: number) => { const th = (k / STEPS) * Math.PI / 2, d = R * (1 - Math.sin(th)); return { y: out - d, half: hw - d * T, z: R * (1 - Math.cos(th)) }; };
    for (const top of [false, true]) for (let k = 0; k < STEPS; k++) {
      const a = at(k), b = at(k + 1), z = (v: number) => (top ? H - v : v), eye: V = [0, -9999, top ? -9999 : 9999];
      if (part === 'end' && !top) for (const s of [-1, 1]) quad([s * a.half, a.y, z(a.z)], [s * GW, a.y, z(a.z)], [s * GW, b.y, z(b.z)], [s * b.half, b.y, z(b.z)], eye); // the goal mouth stays open
      else quad([-a.half, a.y, z(a.z)], [a.half, a.y, z(a.z)], [b.half, b.y, z(b.z)], [-b.half, b.y, z(b.z)], eye);
    }
    if (part === 'end') { for (const s of [-1, 1]) quad([s * hw, out, 0], [s * GW, out, 0], [s * GW, out, H], [s * hw, out, H], e); quad([-GW, out, GH], [GW, out, GH], [GW, out, H], [-GW, out, H], e); }
    else quad([-hw, out, 0], [hw, out, 0], [hw, out, H], [-hw, out, H], e);
  }
  const t = new Float32Array(o); cache.set(part, t); return t;
}

const BIG = [[3584, 0], [3072, 4096]], SMALL = [[0, 4240], [1792, 4184], [940, 3308], [0, 2816], [3584, 2484], [1788, 2300], [2048, 1036], [0, 1024], [1024, 0]];
/** Everything the stadium is made of: 12 solid parts, two goals and 34 boost pads. */
export function stadiumLayout(): { pieces: Partial<Piece>[]; zones: Partial<Zone>[] } {
  const pieces: Partial<Piece>[] = [], zones: Partial<Zone>[] = [], blue = '#8fa9cc', orange = '#ccaf8f';
  const add = (part: StadiumPart, x: number, y: number, z: number, rot: number, color?: string) => { const { w, l, h } = STADIUM_PARTS[part]; pieces.push({ kind: 'stadium', part, x, y, z, rot, w, l, h, color }); };
  add('floor', 0, 0, -60, 0); add('ceiling', 0, 0, H, 0);
  add('side', X - R / 2, 0, 0, -90); add('side', -X + R / 2, 0, 0, 90);
  const m = [(X + (C - Y)) / 2, ((C - X) + Y) / 2], d = (R / 2) * Math.SQRT1_2;
  for (const sx of [1, -1]) for (const sy of [1, -1]) add('corner', sx * (m[0] - d), sy * (m[1] - d), 0, sy > 0 ? -45 * sx : 180 + 45 * sx, sy > 0 ? orange : blue);
  for (const s of [-1, 1]) { add('end', 0, s * (Y - R / 2), 0, s > 0 ? 0 : 180, s > 0 ? orange : blue); add('goal', 0, s * (Y + BACK) / 2, 0, s > 0 ? 0 : 180, s > 0 ? '#c2701f' : '#2b62b8'); }
  // the ball counts once all of it is over the line, as in the built-in stadium
  for (const s of [-1, 1]) zones.push({ kind: 'goal', name: s > 0 ? 'Orange goal' : 'Blue goal', x: 0, y: s * (Y + 95 + BACK) / 2, z: 0, rot: s > 0 ? 90 : 270, w: 2 * GW, l: BACK - Y - 95, h: GH, team: s > 0 ? 0 : 1 });
  let n = 0;
  const pads = (list: number[][], power: number, every: number, size: number) => { // each listed once; the stadium is the same on all four sides
    for (const [x, y] of list) for (const sx of x ? [1, -1] : [1]) for (const sy of y ? [1, -1] : [1]) zones.push({ kind: 'boost', name: `Boost ${++n}`, x: x * sx, y: y * sy, z: 0, rot: 0, w: size, l: size, h: 165, power, every });
  };
  pads(BIG, 100, 10, 370); pads(SMALL, 12, 4, 255);
  return { pieces, zones };
}

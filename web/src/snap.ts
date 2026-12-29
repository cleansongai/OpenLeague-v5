// Where a dragged object lands: resting on (or against) the surface under the cursor, then lined up with its
// neighbours. Plain maths in sim axes (no three.js), so it's tested in Node.
import { rotation, type Piece, type Zone } from './pieces.ts';

export type V3 = [number, number, number];
export type Item = Piece | Zone;
export interface Surface { point: V3; normal: V3; }       // normal points back towards the camera
export interface SnapResult { pos: V3; with: Piece[]; }   // the pieces it lined up with, to highlight

const isPiece = (i: Item): i is Piece => 'pitch' in i;
/** Half sizes along the item's own x and y, and its height. Zones are l deep along their facing (x), w across (y). */
const half = (i: Item): V3 => (isPiece(i) ? [i.w / 2, i.l / 2, i.h] : [i.l / 2, i.w / 2, i.h]);
const matrix = (i: Item) => rotation(isPiece(i) ? i : { rot: i.rot });
const level = (i: Item) => !isPiece(i) || (Math.abs(Math.sin((i.pitch * Math.PI) / 180)) < 1e-3 && Math.abs(Math.sin((i.roll * Math.PI) / 180)) < 1e-3 && Math.cos((i.pitch * Math.PI) / 180) > 0 && Math.cos((i.roll * Math.PI) / 180) > 0);
const quarter = (a: number) => { const q = Math.round(a / 90); return Math.abs(a - q * 90) < 0.05 ? ((q % 4) + 4) % 4 : null; };

/** How far the item's box reaches along direction n, measured from its base centre (the smallest dot product). */
function reach(i: Item, n: V3): number {
  const [hx, hy, h] = half(i), m = matrix(i); let least = Infinity;
  for (const x of [-hx, hx]) for (const y of [-hy, hy]) for (const z of [0, h])
    least = Math.min(least, n[0] * (m[0] * x + m[1] * y + m[2] * z) + n[1] * (m[3] * x + m[4] * y + m[5] * z) + n[2] * (m[6] * x + m[7] * y + m[8] * z));
  return least;
}

/** Put the item on the surface: standing on floors and slopes, pressed flat against walls, hanging from ceilings. */
export function rest(i: Item, s: Surface): V3 {
  const [x, y, z] = s.point, n = s.normal;
  if (!isPiece(i) && i.kind === 'ball') { const r = i.ball!.radius; return [x + n[0] * r, y + n[1] * r, z + n[2] * r - r]; }
  if (n[2] > 0.5) return [x, y, z];
  const low = Math.abs(n[2]) < 0.5 ? z - i.h / 2 : z, d = reach(i, n); // on a wall, the cursor holds its middle
  return [x - n[0] * d, y - n[1] * d, low - n[2] * d];
}

/** Line the item up with nearby pieces (edges touching, edges flush, or centres in line), else with the 50 uu grid. */
export function align(i: Item, pos: V3, others: Piece[], normal: V3 | null, reachUu: number, grid = 50): SnapResult {
  if (!level(i)) return { pos, with: [] };
  const a = (i.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const into = (p: V3): V3 => [p[0] * c + p[1] * s, -p[0] * s + p[1] * c, p[2]], out = (p: V3): V3 => [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
  const me = half(i), at = into(pos), n = normal ? into(normal) : null, locked = [0, 1, 2].map((k) => !!n && Math.abs(n[k]) > 0.3);
  const mine = [[at[0] - me[0], at[0] + me[0]], [at[1] - me[1], at[1] + me[1]], [at[2], at[2] + me[2]]];
  const best: ({ d: number; p: Piece } | null)[] = [null, null, null];
  for (const p of others) {
    const q = quarter(p.rot - i.rot); if (q === null || !level(p)) continue; // only pieces turned the same way line up
    const o = into([p.x, p.y, p.z]), hx = q % 2 ? p.l / 2 : p.w / 2, hy = q % 2 ? p.w / 2 : p.l / 2;
    const theirs = [[o[0] - hx, o[0] + hx], [o[1] - hy, o[1] + hy], [o[2], o[2] + p.h]];
    const near = [0, 1, 2].map((k) => mine[k][0] <= theirs[k][1] + reachUu * 1.5 && mine[k][1] >= theirs[k][0] - reachUu * 1.5);
    if (!near.every(Boolean)) continue;
    for (let k = 0; k < 3; k++) {
      if (locked[k]) continue;
      const [m0, m1] = mine[k], [t0, t1] = theirs[k];
      for (const d of [t0 - m1, t1 - m0, t0 - m0, t1 - m1, (t0 + t1) / 2 - (m0 + m1) / 2]) if (Math.abs(d) <= reachUu && (!best[k] || Math.abs(d) < Math.abs(best[k]!.d) - 0.01)) best[k] = { d, p };
    }
  }
  const p2 = at.slice() as V3, square = quarter(i.rot) !== null;
  for (let k = 0; k < 3; k++) if (!locked[k]) { if (best[k]) p2[k] += best[k]!.d; else if (k === 2 || square) p2[k] = Math.round(p2[k] / grid) * grid; }
  const r = out(p2).map((v) => Math.round(v * 100) / 100) as V3;
  if (!square && !best[0] && !best[1] && !locked[0] && !locked[1]) { r[0] = Math.round(r[0] / grid) * grid; r[1] = Math.round(r[1] / grid) * grid; }
  return { pos: r, with: [...new Set(best.filter((b) => b).map((b) => b!.p))] };
}

/** The turn nearest to `want` that squares up with a piece turned by `to`. */
export const squareUp = (want: number, to: number) => to + Math.round((want - to) / 90) * 90;

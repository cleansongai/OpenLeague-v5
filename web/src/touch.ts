// Surfaces you mustn't touch ("lava"). Checks the car's hitbox against their triangles, moving pieces included.
import type { CarState, HitboxInfo } from '../sim/openleague-sim.ts';
import { isMoving, motionOf, motionPose, orientedTriangles, type AssetLookup, type Piece } from './pieces.ts';
import type { Motion } from '../sim/openleague-sim.ts';

export class Touch {
  private list: { t: Float32Array; p: Piece; r: number; m: Motion | null }[];
  constructor(pieces: Piece[], assets?: AssetLookup) {
    this.list = pieces.filter((p) => p.lava && !p.ghost).map((p) => { const t = orientedTriangles(p, assets); let r = 0; for (let i = 0; i < t.length; i += 3) r = Math.max(r, Math.hypot(t[i], t[i + 1], t[i + 2])); return { t, p, r, m: isMoving(p) ? motionOf(p) : null }; });
  }
  get any() { return this.list.length > 0; }
  hit(car: CarState, box: HitboxInfo, tick: number, pad = 6): boolean {
    const { pos, rot: R } = car.body, H = [box.size[0] / 2 + pad, box.size[1] / 2 + pad, box.size[2] / 2 + pad + 6], o = box.offset; // the wheels hang a little lower
    const c = [0, 1, 2].map((k) => pos[k] + R[k] * o[0] + R[3 + k] * o[1] + R[6 + k] * o[2]), reach = Math.hypot(...H);
    for (const { t, p, r, m } of this.list) {
      const s = m ? motionPose(m, tick) : null, bx = p.x + (s?.offset[0] ?? 0), by = p.y + (s?.offset[1] ?? 0), bz = p.z + (s?.offset[2] ?? 0);
      const d = [c[0] - bx, c[1] - by, c[2] - bz]; if (Math.hypot(d[0], d[1], d[2]) > r + reach) continue;
      const ca = s ? Math.cos(s.angle) : 1, sa = s ? Math.sin(s.angle) : 0, [ax, ay, az] = m?.axis ?? [0, 0, 1], v = new Array<number>(9);
      for (let i = 0; i < t.length; i += 9) {
        for (let k = 0; k < 3; k++) {
          let x = t[i + k * 3], y = t[i + k * 3 + 1], z = t[i + k * 3 + 2];
          if (s?.angle) { const q = (ax * x + ay * y + az * z) * (1 - ca), nx = x * ca + (ay * z - az * y) * sa + ax * q, ny = y * ca + (az * x - ax * z) * sa + ay * q; z = z * ca + (ax * y - ay * x) * sa + az * q; x = nx; y = ny; }
          x -= d[0]; y -= d[1]; z -= d[2];
          for (let a = 0; a < 3; a++) v[k * 3 + a] = x * R[a * 3] + y * R[a * 3 + 1] + z * R[a * 3 + 2]; // into the car's frame
        }
        if (overlap(v, H)) return true;
      }
    }
    return false;
  }
}
/** Triangle against a box centred on the origin (separating axes). */
function overlap(v: number[], h: number[]): boolean {
  for (let a = 0; a < 3; a++) if (Math.min(v[a], v[3 + a], v[6 + a]) > h[a] || Math.max(v[a], v[3 + a], v[6 + a]) < -h[a]) return false;
  const e = [[v[3] - v[0], v[4] - v[1], v[5] - v[2]], [v[6] - v[3], v[7] - v[4], v[8] - v[5]], [v[0] - v[6], v[1] - v[7], v[2] - v[8]]];
  const apart = (x: number, y: number, z: number) => { const p = v[0] * x + v[1] * y + v[2] * z, q = v[3] * x + v[4] * y + v[5] * z, s = v[6] * x + v[7] * y + v[8] * z, r = h[0] * Math.abs(x) + h[1] * Math.abs(y) + h[2] * Math.abs(z); return Math.min(p, q, s) > r || Math.max(p, q, s) < -r; };
  if (apart(e[0][1] * e[1][2] - e[0][2] * e[1][1], e[0][2] * e[1][0] - e[0][0] * e[1][2], e[0][0] * e[1][1] - e[0][1] * e[1][0])) return false;
  for (const [x, y, z] of e) if (apart(0, -z, y) || apart(z, 0, -x) || apart(-y, x, 0)) return false;
  return true;
}

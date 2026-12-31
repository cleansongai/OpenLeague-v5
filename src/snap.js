// Built from src/snap.ts (GPL-3.0). Edit the .ts source, not this file.
import { rotation } from "./pieces.js";
const isPiece = (i) => "pitch" in i;
const half = (i) => isPiece(i) ? [i.w / 2, i.l / 2, i.h] : [i.l / 2, i.w / 2, i.h];
const matrix = (i) => rotation(isPiece(i) ? i : { rot: i.rot });
const level = (i) => !isPiece(i) || Math.abs(Math.sin(i.pitch * Math.PI / 180)) < 1e-3 && Math.abs(Math.sin(i.roll * Math.PI / 180)) < 1e-3 && Math.cos(i.pitch * Math.PI / 180) > 0 && Math.cos(i.roll * Math.PI / 180) > 0;
const quarter = (a) => {
  const q = Math.round(a / 90);
  return Math.abs(a - q * 90) < 0.05 ? (q % 4 + 4) % 4 : null;
};
function reach(i, n) {
  const [hx, hy, h] = half(i), m = matrix(i);
  let least = Infinity;
  for (const x of [-hx, hx]) for (const y of [-hy, hy]) for (const z of [0, h])
    least = Math.min(least, n[0] * (m[0] * x + m[1] * y + m[2] * z) + n[1] * (m[3] * x + m[4] * y + m[5] * z) + n[2] * (m[6] * x + m[7] * y + m[8] * z));
  return least;
}
function rest(i, s) {
  const [x, y, z] = s.point, n = s.normal;
  if (!isPiece(i) && i.kind === "ball") {
    const r = i.ball.radius;
    return [x + n[0] * r, y + n[1] * r, z + n[2] * r - r];
  }
  if (n[2] > 0.5) return [x, y, z];
  const low = Math.abs(n[2]) < 0.5 ? z - i.h / 2 : z, d = reach(i, n);
  return [x - n[0] * d, y - n[1] * d, low - n[2] * d];
}
function align(i, pos, others, normal, reachUu, grid = 50) {
  if (!level(i)) return { pos, with: [] };
  const a = i.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const into = (p) => [p[0] * c + p[1] * s, -p[0] * s + p[1] * c, p[2]], out = (p) => [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
  const me = half(i), at = into(pos), n = normal ? into(normal) : null, locked = [0, 1, 2].map((k) => !!n && Math.abs(n[k]) > 0.3);
  const mine = [[at[0] - me[0], at[0] + me[0]], [at[1] - me[1], at[1] + me[1]], [at[2], at[2] + me[2]]];
  const best = [null, null, null];
  for (const p of others) {
    const q = quarter(p.rot - i.rot);
    if (q === null || !level(p)) continue;
    const o = into([p.x, p.y, p.z]), hx = q % 2 ? p.l / 2 : p.w / 2, hy = q % 2 ? p.w / 2 : p.l / 2;
    const theirs = [[o[0] - hx, o[0] + hx], [o[1] - hy, o[1] + hy], [o[2], o[2] + p.h]];
    const near = [0, 1, 2].map((k) => mine[k][0] <= theirs[k][1] + reachUu * 1.5 && mine[k][1] >= theirs[k][0] - reachUu * 1.5);
    if (!near.every(Boolean)) continue;
    for (let k = 0; k < 3; k++) {
      if (locked[k]) continue;
      const [m0, m1] = mine[k], [t0, t1] = theirs[k];
      for (const d of [t0 - m1, t1 - m0, t0 - m0, t1 - m1, (t0 + t1) / 2 - (m0 + m1) / 2]) if (Math.abs(d) <= reachUu && (!best[k] || Math.abs(d) < Math.abs(best[k].d) - 0.01)) best[k] = { d, p };
    }
  }
  const p2 = at.slice(), square = quarter(i.rot) !== null;
  for (let k = 0; k < 3; k++) if (!locked[k]) {
    if (best[k]) p2[k] += best[k].d;
    else if (k === 2 || square) p2[k] = Math.round(p2[k] / grid) * grid;
  }
  const r = out(p2).map((v) => Math.round(v * 100) / 100);
  if (!square && !best[0] && !best[1] && !locked[0] && !locked[1]) {
    r[0] = Math.round(r[0] / grid) * grid;
    r[1] = Math.round(r[1] / grid) * grid;
  }
  return { pos: r, with: [...new Set(best.filter((b) => b).map((b) => b.p))] };
}
const squareUp = (want, to) => to + Math.round((want - to) / 90) * 90;
export {
  align,
  rest,
  squareUp
};

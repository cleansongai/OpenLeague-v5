// Arena builder pieces -> triangle soup (sim coordinates, uu). Used for both collision and rendering,
// so what you see is exactly what you hit.
export type PieceKind = 'block' | 'ramp' | 'pillar' | 'wall' | 'kicker';

export interface Piece {
  kind: PieceKind;
  x: number; y: number;      // centre on the field (uu)
  rot: number;               // degrees around Z
  w: number; l: number; h: number; // width (x), length (y), height (z) before rotation
}

export const PIECE_KINDS: { kind: PieceKind; name: string; w: number; l: number; h: number }[] = [
  { kind: 'block', name: 'Block', w: 600, l: 600, h: 300 },
  { kind: 'ramp', name: 'Ramp', w: 800, l: 1200, h: 400 },
  { kind: 'kicker', name: 'Kicker', w: 900, l: 500, h: 150 },
  { kind: 'pillar', name: 'Pillar', w: 300, l: 300, h: 1200 },
  { kind: 'wall', name: 'Wall', w: 1600, l: 120, h: 500 },
];

type V = [number, number, number];

function quad(out: number[], a: V, b: V, c: V, d: V) { out.push(...a, ...b, ...c, ...a, ...c, ...d); }
function tri(out: number[], a: V, b: V, c: V) { out.push(...a, ...b, ...c); }

/** Local geometry centred on (0,0), z from 0 up. */
function local(p: Piece): number[] {
  const o: number[] = [];
  const hw = p.w / 2, hl = p.l / 2, h = p.h;
  if (p.kind === 'ramp' || p.kind === 'kicker') {
    // wedge rising along +y: low edge at -l/2 (z=0), high edge at +l/2 (z=h)
    const a: V = [-hw, -hl, 0], b: V = [hw, -hl, 0], c: V = [hw, hl, 0], d: V = [-hw, hl, 0];
    const e: V = [-hw, hl, h], f: V = [hw, hl, h];
    quad(o, a, b, f, e);          // slope
    quad(o, d, c, b, a);          // bottom
    quad(o, c, d, e, f);          // back
    tri(o, a, e, d); tri(o, b, c, f); // sides
    return o;
  }
  if (p.kind === 'pillar') {
    const n = 12, r = Math.min(hw, hl);
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
      const p0: V = [Math.cos(a0) * r, Math.sin(a0) * r, 0], p1: V = [Math.cos(a1) * r, Math.sin(a1) * r, 0];
      quad(o, p0, p1, [p1[0], p1[1], h], [p0[0], p0[1], h]);
      tri(o, [0, 0, h], [p0[0], p0[1], h], [p1[0], p1[1], h]);
    }
    return o;
  }
  // block / wall: box
  const v: V[] = [[-hw, -hl, 0], [hw, -hl, 0], [hw, hl, 0], [-hw, hl, 0], [-hw, -hl, h], [hw, -hl, h], [hw, hl, h], [-hw, hl, h]];
  const faces = [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]];
  for (const [a, b, c, d] of faces) quad(o, v[a], v[b], v[c], v[d]);
  return o;
}

export function pieceTriangles(p: Piece): Float32Array {
  const pts = local(p);
  const r = (p.rot * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
  const out = new Float32Array(pts.length);
  for (let i = 0; i < pts.length; i += 3) {
    const x = pts[i], y = pts[i + 1];
    out[i] = p.x + x * cs - y * sn;
    out[i + 1] = p.y + x * sn + y * cs;
    out[i + 2] = pts[i + 2];
  }
  return out;
}

/** Keep pieces inside the arena and at sane sizes. */
export function clampPiece(p: Piece): Piece {
  const c = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : 0));
  return { ...p, x: c(p.x, -3900, 3900), y: c(p.y, -4900, 4900), rot: ((p.rot % 360) + 360) % 360,
    w: c(p.w, 50, 3000), l: c(p.l, 50, 3000), h: c(p.h, 20, 1900) };
}

// Mirror mode: mirrored things are exact reflections, and edits carry over to the other side.
import { clampPiece, clampZone, PIECE_KINDS, pieceTriangles, motionOf, type Piece, type Zone } from '../src/pieces.ts';
import { mirrorEdit, mirrorPiece, mirrorZone, type MirrorMode } from '../src/mirror.ts';
let fails = 0; const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
// every shape, tilted every way, against a brute-force reflection of its triangles
const bad: string[] = []; let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (const k of PIECE_KINDS) for (let i = 0; i < 6; i++) {
  const p = clampPiece({ kind: k.kind, x: 900, y: -400, z: 100, w: k.w, l: k.l, h: k.h, rot: rnd() * 360, pitch: rnd() * 60 - 30, roll: rnd() * 60 - 30, ...(k.kind === 'road' ? { points: [[0, 0, 0], [500, 900, 100], [-400, 2000, 300]] } : {}) });
  for (const w of ['x', 'y', 'turn'] as const) {
    const sx = w === 'y' ? 1 : -1, sy = w === 'x' ? 1 : -1, a = pieceTriangles(p), b = pieceTriangles(mirrorPiece(p, w)); let worst = 0;
    for (let v = 0; v < a.length; v += 3 * Math.max(1, Math.floor(a.length / 300))) { let d = 1e9; for (let u = 0; u < b.length; u += 3) d = Math.min(d, Math.hypot(b[u] - a[v] * sx, b[u + 1] - a[v + 1] * sy, b[u + 2] - a[v + 2])); worst = Math.max(worst, d); }
    if (worst > 3) bad.push(`${k.kind}/${w} ${worst.toFixed(1)}`);
  }
}
check(!bad.length, bad.length ? `not reflections: ${[...new Set(bad)].slice(0, 6)}` : `all ${PIECE_KINDS.length} shapes mirror exactly, however they're tilted`);
{ const p = clampPiece({ kind: 'wall', x: 500, y: 0, z: 0, rot: 30, move: { dx: 200, dy: 100, dz: 50, period: 4, phase: 0.2, axis: 'z', rpm: 10 } }), a = motionOf(p), b = motionOf(mirrorPiece(p, 'x')); check(b.travel[0] === -a.travel[0] && b.travel[1] === a.travel[1] && b.spinPeriod === -a.spinPeriod, 'moving pieces move and spin the mirrored way'); }
{ const g = mirrorZone(clampZone({ kind: 'goal', y: 2000, rot: 90, team: 0 }), 'y'), l = mirrorZone(clampZone({ kind: 'launch', x: 300, rot: 0 }), 'x'); check(g.y === -2000 && g.rot === 270 && g.team === 1 && l.x === -300 && l.rot === 180, 'goals swap teams across the pitch, launchers face the mirrored way'); }
// edits
const P = (x: number, y: number, e: Partial<Piece> = {}) => clampPiece({ kind: 'block', x, y, z: 0, ...e }), zn = (z: Zone) => `${z.kind} new`;
const go = (old: { pieces: Piece[]; zones?: Zone[] }, f: (m: { pieces: Piece[]; zones: Zone[] }) => void, mode: MirrorMode = 'x') => { const b = { pieces: old.pieces, zones: old.zones ?? [] }, a = structuredClone(b); f(a); mirrorEdit(b, a, mode, zn); return a; };
check(go({ pieces: [] }, (m) => m.pieces.push(P(400, 100))).pieces.map((p) => p.x).join() === '400,-400', 'adding on one side adds on the other');
check(go({ pieces: [] }, (m) => m.pieces.push(P(400, 100)), 'both').pieces.length === 4 && go({ pieces: [] }, (m) => m.pieces.push(P(400, 0)), 'both').pieces.length === 2 && go({ pieces: [] }, (m) => m.pieces.push(P(0, 0)), 'both').pieces.length === 1, 'four corners, two on an axis, one in the middle');
{ const two = go({ pieces: [] }, (m) => m.pieces.push(P(400, 100))); const m = go(two, (q) => { q.pieces[0] = P(900, 300, { rot: 20, color: '#ff0000' }); }); check(m.pieces.length === 2 && m.pieces[1].x === -900 && m.pieces[1].y === 300 && m.pieces[1].rot === 340 && m.pieces[1].color === '#ff0000', 'moving, turning and painting one changes its twin'); const n = go(m, (q) => { q.pieces[1] = P(-100, 300); }); check(n.pieces[0].x === 100, 'it works from either side'); check(go(m, (q) => { q.pieces.splice(0, 1); }).pieces.length === 0, 'deleting one deletes its twin'); }
check(go({ pieces: [P(400, 100)] }, (q) => { q.pieces[0] = P(800, 100); }).pieces.length === 1, 'something without a twin is left alone');
{ const both = go({ pieces: [P(400, 0), P(-400, 0)] }, (q) => { q.pieces[0] = P(600, 0); q.pieces[1] = P(-600, 0); }); check(both.pieces.map((p) => p.x).join() === '600,-600', 'changing both at once does not double up'); }
{ const z = go({ pieces: [], zones: [clampZone({ kind: 'checkpoint', name: 'A', order: 1 })] }, (m) => m.zones.push(clampZone({ kind: 'checkpoint', name: 'B', x: 500, order: 2 }))); check(z.zones.length === 3 && z.zones[2].order === 3 && z.zones[2].name === 'checkpoint new', 'mirrored checkpoints get the next number and their own name'); }
console.log(fails ? `MIRROR TEST FAILED (${fails})` : 'MIRROR TEST PASS'); process.exit(fails ? 1 : 0);

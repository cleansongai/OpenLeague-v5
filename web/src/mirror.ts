// Mirror mode: whatever you add, change or remove on one side happens on the other side too. Works by comparing the
// map before and after an edit, so every tool gets it for free. Pure data, no DOM.
import { clampPiece, clampZone, type Piece, type Zone } from './pieces.ts';

/** x = left and right swap, y = front and back swap, both = all four corners, turn = a half turn (fair for two teams). */
export type MirrorMode = 'x' | 'y' | 'both' | 'turn';
export const MIRRORS: { id: MirrorMode; name: string; help: string }[] = [
  { id: 'x', name: 'Side to side', help: 'The two long sides of a pitch match.' },
  { id: 'y', name: 'End to end', help: 'Both goal ends match, and goals swap teams.' },
  { id: 'both', name: 'Four corners', help: 'Everything appears in all four corners.' },
  { id: 'turn', name: 'Half turn', help: 'The other half is turned around the middle, so both teams see exactly the same.' },
];
type Way = 'x' | 'y' | 'turn';
const ways = (m: MirrorMode): Way[] => (m === 'both' ? ['x', 'y', 'turn'] : [m]);
const deg = (a: number) => { const r = Math.round((((a % 360) + 360) % 360) * 100) / 100; return r === 360 ? 0 : r; }, flip = (v: number) => (v === 0 ? 0 : -v);
const spot = (x: number, y: number, w: Way): [number, number] => [w === 'y' ? x : flip(x), w === 'x' ? y : flip(y)];

export function mirrorPiece(p: Piece, w: Way): Piece {
  const q = structuredClone(p); [q.x, q.y] = spot(p.x, p.y, w);
  if (w === 'turn') q.rot = deg(p.rot + 180); else { q.rot = deg(w === 'x' ? -p.rot : 180 - p.rot); q.roll = deg(-p.roll); if (q.points) q.points = q.points.map(([x, y, z]) => [flip(x), y, z]); } // shapes are the same left and right
  if (q.move) { [q.move.dx, q.move.dy] = spot(q.move.dx, q.move.dy, w); if (w !== 'turn' && q.move.axis !== 'x') q.move.rpm = flip(q.move.rpm); }
  return clampPiece(q);
}
export function mirrorZone(z: Zone, w: Way): Zone {
  const q = structuredClone(z); [q.x, q.y] = spot(z.x, z.y, w); q.rot = deg(w === 'x' ? 180 - z.rot : w === 'y' ? -z.rot : z.rot + 180);
  delete q.main; // there's only one main ball
  if (z.kind === 'goal' && w !== 'x') q.team = z.team ? 0 : 1;
  return clampZone(q);
}

interface Lists { pieces: Piece[]; zones: Zone[]; }
const near = (a: { kind: string; x: number; y: number; z: number }, b: { kind: string; x: number; y: number; z: number }) => a.kind === b.kind && Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 3;

/** Repeat on the other side(s) what changed between `before` and `after`. Edits `after`; what was there keeps its number
 *  unless something is removed. `names` makes a fresh name for a copied zone. Returns how many things it touched. */
export function mirrorEdit(before: Lists, after: Lists, mode: MirrorMode, name: (z: Zone) => string): number {
  let n = 0;
  const side = <T extends Piece | Zone>(old: T[], now: T[], turn: (t: T, w: Way) => T, fresh: (t: T) => T) => {
    const J = (t: T) => JSON.stringify(t);
    if (now.length < old.length) { // removed: take the twins away as well
      const left = new Map<string, number>(); for (const t of now) left.set(J(t), (left.get(J(t)) ?? 0) + 1);
      const gone = old.filter((t) => { const k = J(t), c = left.get(k) ?? 0; if (c) left.set(k, c - 1); return !c; });
      if (now.length && gone.length <= old.length / 2 + 1) for (const g of gone) for (const w of ways(mode)) { const m = turn(g, w), i = now.findIndex((t) => near(t, m)); if (i >= 0) { now.splice(i, 1); n++; } }
      return;
    }
    const done = new Set<number>();
    for (let i = 0; i < old.length; i++) {
      if (J(old[i]) === J(now[i]) || done.has(i)) continue; done.add(i);
      for (const w of ways(mode)) {
        const was = turn(old[i], w), j = old.findIndex((t, k) => k !== i && !done.has(k) && near(t, was)); if (j < 0) continue;
        const m = turn(now[i], w); if ('name' in m) (m as Zone).name = (old[j] as Zone).name; if ('order' in m && (old[j] as Zone).order) (m as Zone).order = (old[j] as Zone).order;
        now[j] = m; done.add(j); n++;
      }
    }
    for (let i = old.length, end = now.length; i < end; i++) for (const w of ways(mode)) { const m = turn(now[i], w); if (now.some((t) => near(t, m))) continue; now.push(fresh(m)); n++; } // on the middle line it is its own twin
  };
  side(before.pieces, after.pieces, mirrorPiece, (p) => p);
  side(before.zones, after.zones, mirrorZone, (z) => { const q = { ...z, name: name(z) }; if (q.order && ['checkpoint', 'finish'].includes(q.kind)) q.order = Math.max(...after.zones.map((o) => o.order ?? 0)) + 1; return q; });
  return n;
}

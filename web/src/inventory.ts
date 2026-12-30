// What the editor's inventory holds: categories, pictures for every object, and the player's own saved parts.
import { clampPiece, clampZone, localTriangles, PIECE_KINDS, pieceTriangles, type Piece, type PieceKind, type Zone, type ZoneKind } from './pieces.ts';

export interface Category { id: string; name: string; color: string; shapes: PieceKind[]; zones: ZoneKind[]; }
/** Every shape and zone is in exactly one of these; "My parts" and "Builders" are filled in by the editor. */
export const CATEGORIES: Category[] = [
  { id: 'blocks', name: 'Blocks', color: '#ffb05c', shapes: ['block', 'wall', 'pillar', 'sphere'], zones: [] },
  { id: 'ramps', name: 'Ramps', color: '#fbbf24', shapes: ['ramp', 'kicker', 'curve', 'halfpipe'], zones: [] },
  { id: 'track', name: 'Track', color: '#38bdf8', shapes: ['road', 'ring', 'tube'], zones: ['start', 'checkpoint', 'finish'] },
  { id: 'power', name: 'Movers', color: '#f472b6', shapes: [], zones: ['boost', 'launch', 'teleport'] },
  { id: 'ball', name: 'Balls & goals', color: '#4ade80', shapes: [], zones: ['ball', 'ballspawn', 'goal'] },
  { id: 'games', name: 'Game rules', color: '#a78bfa', shapes: [], zones: ['coin', 'hide', 'kill', 'trigger'] },
  { id: 'mine', name: 'My parts', color: '#e2e8f0', shapes: [], zones: [] },
  { id: 'builders', name: 'Builders', color: '#2dd4bf', shapes: [], zones: [] },
];

/** Shaded picture of some triangles (sim axes), as an SVG. */
export function sketch(t: ArrayLike<number>, tint: (triangle: number) => number[] = () => [255, 176, 92]): string {
  const a = -0.75, e = 0.5, ca = Math.cos(a), sa = Math.sin(a), ce = Math.cos(e), se = Math.sin(e);
  const view = (x: number, y: number, z: number) => { const u = x * ca - y * sa, v = x * sa + y * ca; return [u, -(z * ce + v * se), v * ce - z * se]; }; // right, down, depth
  const faces: { d: number; s: number; p: number[][]; c: number[] }[] = []; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (let i = 0; i < t.length; i += 9) {
    const p = [0, 3, 6].map((j) => view(t[i + j], t[i + j + 1], t[i + j + 2]));
    const ux = t[i + 3] - t[i], uy = t[i + 4] - t[i + 1], uz = t[i + 5] - t[i + 2], vx = t[i + 6] - t[i], vy = t[i + 7] - t[i + 1], vz = t[i + 8] - t[i + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], len = Math.hypot(...n) || 1;
    faces.push({ d: p[0][2] + p[1][2] + p[2][2], s: Math.abs(n[2] / len) * 0.55 + Math.abs(n[0] / len) * 0.3 + 0.2, p, c: tint(i / 9) });
    for (const q of p) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
  }
  const f = Math.min(196 / Math.max(1, x1 - x0), 104 / Math.max(1, y1 - y0)), ox = 110 - ((x0 + x1) / 2) * f, oy = 60 - ((y0 + y1) / 2) * f;
  return `<svg viewBox="0 0 220 120" aria-hidden="true">${faces.sort((p, q) => q.d - p.d).map((g) => { const c = `rgb(${g.c.map((v) => Math.round(v * Math.min(1, g.s))).join()})`; return `<path d="M${g.p.map((q) => `${(q[0] * f + ox).toFixed(1)} ${(q[1] * f + oy).toFixed(1)}`).join('L')}Z" fill="${c}" stroke="${c}" stroke-width=".6"/>`; }).join('')}</svg>`;
}
const drawings = new Map<string, string>();
/** Picture of a shape, made from the same triangles you drive on. */
export function drawing(kind: PieceKind): string {
  let s = drawings.get(kind); if (s) return s;
  const k = PIECE_KINDS.find((q) => q.kind === kind)!, road = kind === 'road' ? { points: [[0, 0, 0], [900, 900, 0], [500, 2200, 0], [1500, 3200, 0]] as [number, number, number][], w: 700 } : {};
  s = sketch(localTriangles(clampPiece({ kind, w: k.w, l: k.l, h: k.h, ...road }))); drawings.set(kind, s); return s;
}

const svg = (body: string) => `<svg viewBox="0 0 48 40" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const gate = (extra: string) => svg(`<path d="M8 36V8h32v28"/>${extra}`);
/** Pictures of things that aren't solid. */
export const ZONE_ICONS: Record<ZoneKind, string> = {
  start: svg('<rect x="5" y="12" width="38" height="16" rx="5"/><path d="M14 20h18m-6-5 6 5-6 5"/>'),
  checkpoint: gate('<path d="m17 21 5 5 9-10"/>'),
  finish: gate('<path d="M8 8h32v10H8z" /><path fill="currentColor" stroke="none" d="M8 8h8v5H8zm16 0h8v5h-8zm-8 5h8v5h-8zm16 0h8v5h-8z"/>'),
  boost: svg('<path fill="currentColor" d="M27 4 13 23h9l-2 13 15-20h-9z"/>'),
  launch: svg('<path d="M6 34h22L6 26z" fill="currentColor"/><path d="M18 22C24 10 32 7 41 7m-8-4 8 4-6 7"/>'),
  teleport: svg('<ellipse cx="13" cy="20" rx="6" ry="14"/><ellipse cx="35" cy="20" rx="6" ry="14"/><path d="M17 20h11m-4-4 4 4-4 4"/>'),
  kill: svg('<path d="M36 13A15 15 0 1 0 39 24M37 5v9h-9"/>'),
  goal: svg('<path d="M5 33V9h38v24M5 9l7 6h24l7-6M12 15v18m24-18v18"/><path stroke-width="1.5" d="M20 15v18m8-18v18M12 24h24"/>'),
  ball: svg('<circle cx="24" cy="20" r="15"/><path d="m24 12 7 5-3 8h-8l-3-8z" fill="currentColor"/>'),
  ballspawn: svg('<path d="M8 5h32l-7 9H15z" fill="currentColor"/><circle cx="24" cy="29" r="7"/><path stroke-width="2" d="M10 22v8m28-8v8"/>'),
  coin: svg('<ellipse cx="24" cy="20" rx="13" ry="15"/><path d="M24 12v16"/>'),
  hide: svg('<path d="M4 20c10-15 30-15 40 0-10 15-30 15-40 0zM8 36 40 4"/>'),
  trigger: svg('<path d="m15 9-10 11 10 11M33 9l10 11-10 11M27 6l-6 28"/>'),
};
/** Pictures for the four builders. */
export const BUILDER_ICONS: Record<string, string> = {
  rings: svg('<ellipse cx="13" cy="26" rx="6" ry="10"/><ellipse cx="26" cy="19" rx="5" ry="9"/><ellipse cx="38" cy="12" rx="4" ry="8"/>'),
  sports: svg('<path d="M5 8h38v24H5zM24 8v24M5 15h6v10H5m38-10h-6v10h6"/><circle cx="24" cy="20" r="5"/>'),
  party: svg('<path d="M6 34V22h12v12M18 34V12h12v22M30 34v-8h12v8M4 34h40"/><path d="m24 2 1.500 3 3 .5-2 2"/>'),
  twists: svg('<path d="M25 20a3 3 0 1 1-4-4 7 7 0 1 1 1 13A12 12 0 1 1 36 14"/>'),
};
const line = (body: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
export const TOOL_ICONS = {
  move: line('<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>'),
  rotate: line('<path d="M20 12a8 8 0 1 1-2.5-5.8M20 3v5h-5"/>'),
  scale: line('<rect x="4" y="11" width="9" height="9" rx="1"/><path d="m13 11 7-7m-5 0h5v5"/>'),
  paint: line('<path d="M12 3s7 7.2 7 11.5a7 7 0 0 1-14 0C5 10.200 12 3 12 3z"/><path d="M9 15a3 3 0 0 0 3 3"/>'),
  erase: line('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5"/>'),
  mirror: line('<path d="M12 3v18" stroke-dasharray="2.500 3"/><path d="M9 7v10H3zM15 7v10h6z"/>'),
  snap: line('<path d="M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4zM6 8h4m4 0h4"/>'),
  build: line('<path d="m14 6 4 4M4 20l10-10M13 3l8 8-3 3-8-8z"/>'),
  import: line('<path d="M12 15V4M8 8l4-4 4 4M4 15v5h16v-5"/>'),
  pen: line('<path d="M4 20c0-9 16-4 16-14"/><circle cx="4" cy="20" r="1.500"/><circle cx="20" cy="5" r="1.500"/>'),
};

// ---------------- a few objects handled as one ----------------
export interface Lists { pieces: Piece[]; zones: Zone[]; }
export interface Part extends Lists { name: string; assets: { id: string; name: string; ext: string }[]; }
type Item = Piece | Zone;
/** Middle of a group on the ground plane, and its lowest point. */
export function middle(items: Item[]): [number, number, number] {
  const x = items.map((i) => i.x), y = items.map((i) => i.y); return [(Math.min(...x) + Math.max(...x)) / 2, (Math.min(...y) + Math.max(...y)) / 2, Math.min(...items.map((i) => i.z))];
}
/** Move by d and turn (degrees) around p. */
export function shift<T extends Item>(it: T, p: number[], d: number[], turn = 0): T {
  const q = structuredClone(it), a = (turn * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), r2 = (v: number) => Math.round(v * 100) / 100, x = it.x - p[0], y = it.y - p[1];
  q.x = r2(p[0] + d[0] + x * c - y * s); q.y = r2(p[1] + d[1] + x * s + y * c); q.z = r2(it.z + d[2]); q.rot = r2(it.rot + turn);
  const m = (q as Piece).move; if (m && turn) { const { dx, dy } = m; m.dx = r2(dx * c - dy * s); m.dy = r2(dx * s + dy * c); }
  return ('order' in it || 'name' in it ? clampZone(q as Zone) : clampPiece(q as Piece)) as T;
}
/** A copy of some objects, stored around their own middle. */
export function makePart(name: string, l: Lists, assets: Part['assets']): Part {
  l = { pieces: l.pieces, zones: l.zones.map((z) => { const q = { ...z }; delete q.main; return q; }) }; const m = middle([...l.pieces, ...l.zones]), to = m.map((v) => -v), used = new Set(l.pieces.map((p) => p.asset).concat(l.zones.map((z) => z.ball?.asset)));
  return { name: name.trim().slice(0, 30) || 'Part', pieces: l.pieces.map((p) => shift(p, m, to)), zones: l.zones.map((z) => shift(z, m, to)), assets: assets.filter((a) => used.has(a.id)) };
}
/** The objects of a part at a place, with fresh names and numbers so they don't clash with what's on the map. */
export function layPart(p: Part, at: number[], zones: Zone[], label: (k: ZoneKind) => string): Lists {
  let order = Math.max(0, ...zones.map((z) => z.order ?? 0)), n = zones.length; const names = new Map<string, string>(), taken = new Set(zones.map((z) => z.name));
  const out = p.zones.map((z) => { const q = shift(z, [0, 0, 0], at); if (q.order) q.order = ++order; do q.name = `${label(z.kind)} ${++n}`; while (taken.has(q.name)); taken.add(q.name); names.set(z.name, q.name); return q; });
  for (const z of out) if (z.target) z.target = names.get(z.target) ?? z.target; // links inside the part stay inside the copy
  return { pieces: p.pieces.map((q) => shift(q, [0, 0, 0], at)), zones: out };
}

const KEY = 'openleague.parts';
export function loadParts(): Part[] {
  try { const l = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Part[]; return l.map((p) => ({ name: String(p.name).slice(0, 30), pieces: p.pieces.map((q) => clampPiece(q)), zones: p.zones.map((q) => clampZone(q)), assets: p.assets ?? [] })); } catch { return []; }
}
export function saveParts(l: Part[]) { try { localStorage.setItem(KEY, JSON.stringify(l)); return true; } catch { return false; } }
export function partPicture(p: Part): string {
  const t: number[] = [], own: number[] = [];
  p.pieces.forEach((q, i) => { if (q.kind === 'mesh' || own.length > 1500) return; const v = pieceTriangles(q); for (let k = 0; k < v.length; k++) t.push(v[k]); for (let k = 0; k < v.length / 9; k++) own.push(i); });
  if (!t.length) return p.zones[0] ? ZONE_ICONS[p.zones[0].kind] : TOOL_ICONS.build;
  const rgb = p.pieces.map((q) => (q.lava ? [255, 90, 30] : q.color ? [1, 3, 5].map((k) => parseInt(q.color!.slice(k, k + 2), 16)) : [255, 176, 92]));
  return sketch(t, (i) => rgb[own[i]]);
}

// Every build tool, once. The editor's build modes, the page API, the local HTTP API and the MCP server all run
// these same commands on a map. Plain data in, plain data out: no DOM, no three.js.
import { stadiumLayout } from './stadium.ts';
import { BALL_PRESETS, clampBall, clampMap, clampPiece, clampZone, isMoving, orientedTriangles, pieceTriangles, roadFrames, rotation, setTwist, GAME_MODES, MAP_LIMIT, MAX_BALLS, ballSlots, PIECE_KINDS, TWISTS, ZONE_KINDS, type AssetLookup, type BallProps, type MapInfo, type Piece, type Zone } from './pieces.ts';
import { Nav } from './nav.ts';
import { tuckedSpots } from './rounds.ts';

/** The part of a mod that commands change. */
export interface Draft { name: string; physics: Record<string, unknown>; map: MapInfo; pieces: Piece[]; zones: Zone[]; }
export type BuildMode = 'rings' | 'sports' | 'party' | 'twists';
export const BUILD_MODES: { id: BuildMode; name: string; color: string; blurb: string; shapes: string[]; zones: string[] }[] = [
  { id: 'rings', name: 'Rings & Races', color: '#38bdf8', blurb: 'Ring courses, tracks and obstacle runs.', shapes: ['road', 'ring', 'ramp', 'kicker', 'halfpipe', 'tube', 'wall', 'pillar'], zones: ['start', 'checkpoint', 'finish', 'boost', 'launch', 'teleport'] },
  { id: 'sports', name: 'Sports & Goals', color: '#4ade80', blurb: 'Courts, table games and goals in odd places.', shapes: ['block', 'wall', 'curve', 'ring', 'pillar', 'sphere'], zones: ['goal', 'ball', 'ballspawn', 'start', 'boost', 'launch'] },
  { id: 'party', name: 'Party Arenas', color: '#fb923c', blurb: 'Sumo, the floor is lava, hide and seek worlds.', shapes: ['block', 'pillar', 'wall', 'ramp', 'sphere'], zones: ['start', 'hide', 'kill', 'launch', 'teleport', 'ballspawn', 'coin'] },
  { id: 'twists', name: 'Twists', color: '#f472b6', blurb: '"Rocket car soccer, but…" Bend one rule and play.', shapes: [], zones: [] },
];
export interface Arg { id: string; label: string; type: 'number' | 'select' | 'check' | 'text' | 'json'; def?: unknown; min?: number; max?: number; step?: number; options?: [string, string][]; help?: string; hidden?: boolean; }
export interface Command { id: string; mode: BuildMode | 'any'; title: string; help: string; button?: string; args: Arg[]; place?: boolean; run(d: Draft, a: Record<string, any>, ctx: Ctx): string; }
export interface Ctx { assets?: AssetLookup; }

const P = (p: Partial<Piece>) => clampPiece(p), Z = (z: Partial<Zone>) => clampZone(z), D = Math.PI / 180;
const rng = (seed: number) => { let r = ((Math.round(seed) + 1) * 2654435761) >>> 0 || 1; return () => { r = (Math.imul(r, 48271) + 11) >>> 0; return (r >>> 4) / 0x10000000; }; };
const n = (id: string, label: string, def: number, min: number, max: number, step = 1, help?: string): Arg => ({ id, label, type: 'number', def, min, max, step, help });
const c = (id: string, label: string, def: boolean, help?: string): Arg => ({ id, label, type: 'check', def, help });
const o = (id: string, label: string, def: string, options: [string, string][], help?: string): Arg => ({ id, label, type: 'select', def, options, help });
const seed: Arg = n('seed', 'Variation', 1, 1, 9999, 1, 'Another number gives another layout.');
const nextOrder = (d: Draft) => Math.max(0, ...d.zones.map((z) => z.order ?? 0)) + 1;
const freshName = (d: Draft, base: string) => { let i = 1; while (d.zones.some((z) => z.name === `${base} ${i}`)) i++; return `${base} ${i}`; };
const block = (x: number, y: number, z: number, w: number, l: number, h: number, extra: Partial<Piece> = {}) => P({ kind: 'block', x, y, z, w, l, h, ...extra });
/** Place parts made around (0,0,0) at a spot, turned by `rot` degrees. */
export function place<T extends Piece | Zone>(list: T[], x: number, y: number, z: number, rot: number): T[] {
  const k = Math.cos(rot * D), s = Math.sin(rot * D);
  return list.map((i) => { const q = structuredClone(i); q.x = x + i.x * k - i.y * s; q.y = y + i.x * s + i.y * k; q.z += z; q.rot = ((i.rot + rot) % 360 + 360) % 360; const m = (q as Piece).move; if (m) { const { dx, dy } = m; m.dx = dx * k - dy * s; m.dy = dx * s + dy * k; } return q; });
}
/** A ring whose hole is centred on a point and faces a direction (yaw and climb in degrees). */
export function ringAt(p: number[], yaw: number, climb: number, size: number, extra: Partial<Piece> = {}): Piece {
  const r = { rot: yaw - 90, pitch: climb, roll: 0 }, m = rotation(r); return P({ kind: 'ring', x: p[0] - (m[2] * size) / 2, y: p[1] - (m[5] * size) / 2, z: p[2] - (m[8] * size) / 2, ...r, w: size, l: 90, h: size, ...extra });
}
const gateIn = (kind: 'checkpoint' | 'finish', name: string, p: number[], yaw: number, size: number, order: number) => Z({ kind, name, order, x: p[0], y: p[1], z: p[2] - (size - 180) / 2, rot: yaw, w: size - 180, l: 170, h: size - 180, fly: true });
const toTrials = (d: Draft) => { d.map.mode = 'trials'; };
const lowest = (d: Draft) => Math.min(...d.pieces.map((p) => p.z + Math.min(0, ...(p.points ?? []).map((q) => q[2]))), ...d.zones.map((z) => z.z), 0);
const openWorld = (d: Draft, ball: boolean) => { if (d.map.base !== 'open') { d.map.base = 'open'; d.map.sky = 'day'; } d.map.ball = ball; if (!ball) d.zones = d.zones.filter((z) => !z.main); };
const check = (d: Draft) => { if (d.pieces.length > 1000 || d.zones.length > 300) throw new Error('That would be more than the 1000 pieces or 300 zones a map can hold'); if (ballSlots(d.zones).length > MAX_BALLS) throw new Error(`${MAX_BALLS} balls at most`); };

export function navOf(d: Draft, assets?: AssetLookup): Nav {
  const solid = d.pieces.filter((p) => !p.ghost && !isMoving(p)), t = [...solid.filter((p) => !p.lava), ...solid.filter((p) => p.lava)].map((p) => pieceTriangles(p, assets)), all = new Float32Array(t.reduce((a, q) => a + q.length, 0));
  let at = 0; const cool = solid.filter((p) => !p.lava).length; let from = 0; t.forEach((q, i) => { if (i === cool) from = at; all.set(q, at); at += q.length; });
  const starts = d.zones.filter((z) => z.kind === 'start');
  return new Nav(all, d.map.base === 'arena', starts.length ? starts.map((z) => [z.x, z.y, z.z]) : [[0, -2000, 17], [0, 0, 17]], cool < solid.length ? from / 9 : Infinity);
}

const PALETTE = ['#38bdf8', '#a78bfa', '#f472b6', '#fb923c', '#facc15', '#4ade80'];

export const COMMANDS: Command[] = [
  // ---------------- Rings & Races ----------------
  { id: 'ring_run', mode: 'rings', title: 'Ring run', button: 'Add a level', place: true,
    help: 'A level of rings to fly through, getting smaller as you go. Run it again and the next level carries on from the last ring.',
    args: [n('count', 'Rings', 10, 2, 60), n('from', 'First ring size', 1100, 350, 3000, 50), n('to', 'Last ring size', 650, 350, 3000, 50), n('gap', 'Distance between', 1500, 400, 6000, 50), n('turn', 'Turning', 25, 0, 80, 5, 'Degrees per ring, at most'), n('climb', 'Climbing', 12, -45, 60, 1, 'Average angle upwards'), c('touch', 'Touching a ring sends you back', true), c('boost', 'Unlimited boost', true), seed],
    run(d, a) {
      const random = rng(a.seed + d.zones.length), end = d.zones.findIndex((z) => z.kind === 'finish' && z.fly), old = end >= 0 ? d.zones[end] : null, level = d.zones.filter((z) => z.kind === 'finish' || /^Level \d+ start$/.test(z.name)).length;
      let yaw = old ? old.rot : a.facing, climb = 0, p = old ? [old.x, old.y, old.z + old.h / 2] : [a.x, a.y, a.z + 500];
      let order = nextOrder(d); openWorld(d, false); toTrials(d);
      if (old) d.zones[end] = Z({ ...old, kind: 'checkpoint', name: freshName(d, 'Level'), order: order++ });
      else {
        const f = [Math.cos(yaw * D), Math.sin(yaw * D)]; d.pieces.push(...place([block(0, 0, -60, 2200, 900, 60, { color: '#e2e8f0' })], a.x, a.y, a.z, yaw)); p = [a.x + f[0] * 900, a.y + f[1] * 900, a.z + 400];
        if (!d.zones.some((z) => z.kind === 'start')) d.zones.push(Z({ kind: 'start', name: 'Start', x: a.x - f[0] * 800, y: a.y - f[1] * 800, z: a.z, rot: yaw }));
      }
      const color = PALETTE[Math.floor(level + d.pieces.length / 9) % PALETTE.length]; let bend = (random() - 0.5) * 2;
      for (let i = 0; i < a.count; i++) {
        bend = Math.max(-1, Math.min(1, bend + (random() - 0.5) * 1.1)); yaw += bend * a.turn; climb = a.climb + (random() - 0.5) * Math.min(50, a.turn);
        const k = Math.cos(climb * D); p = [p[0] + Math.cos(yaw * D) * k * a.gap, p[1] + Math.sin(yaw * D) * k * a.gap, p[2] + Math.sin(climb * D) * a.gap];
        if (Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])) > MAP_LIMIT - 500) throw new Error('That run would leave the map (18,000 uu from the middle). Use fewer rings, shorter gaps or more turning.');
        const size = a.count > 1 ? a.from + ((a.to - a.from) * i) / (a.count - 1) : a.from, last = i === a.count - 1;
        d.pieces.push(ringAt(p, yaw, climb, size, { color: last ? '#facc15' : color, ...(a.touch ? { lava: true } : {}) }));
        d.zones.push(gateIn(last ? 'finish' : 'checkpoint', last ? 'Finish' : freshName(d, 'Ring'), p, yaw, size, order++));
      }
      if (a.boost) d.map.freeBoost = true; else delete d.map.freeBoost;
      d.map.killZ = Math.min(d.map.killZ, Math.max(-MAP_LIMIT, lowest(d) - 1200)); check(d);
      return `${old ? 'Next level' : 'Ring run'} added: ${a.count} rings from ${a.from} to ${a.to} wide`;
    } },
  { id: 'ring', mode: 'rings', title: 'One ring', button: 'Drop a ring where I am', place: true, help: 'Fly to where a ring should be, look the way the car should go, and drop it. The ring and its checkpoint come together.',
    args: [n('size', 'Size', 900, 350, 3000, 50), c('touch', 'Touching it sends you back', true), { id: 'climb', label: 'Climb angle', type: 'number', def: 0, min: -80, max: 80, hidden: true }],
    run(d, a) { const p = [a.x, a.y, a.z], end = d.zones.findIndex((z) => z.kind === 'finish'), order = nextOrder(d); d.pieces.push(ringAt(p, a.facing, a.climb, a.size, { color: '#38bdf8', ...(a.touch ? { lava: true } : {}) })); d.zones.push(gateIn('checkpoint', freshName(d, 'Ring'), p, a.facing, a.size, order)); if (d.map.mode === 'default') toTrials(d); check(d); return `Ring ${order} added${end < 0 ? '. Add a Finish when the course is done' : ''}`; } },
  { id: 'road', mode: 'rings', title: 'Road', help: 'A smooth road through a list of points.', place: true,
    args: [n('width', 'Width', 1000, 200, 6000, 50), n('bank', 'Lean into corners', 20, 0, 60, 5, 'Degrees at most'), c('rails', 'Side rails', true), { id: 'points', label: 'Points', type: 'json', hidden: true, help: 'List of [x, y, z] world positions of the road surface, 2 to 200' }, { id: 'closed', label: 'Loop', type: 'check', def: false, hidden: true, help: 'Join the end to the start' }],
    run(d, a) { const pts = a.points as number[][]; if (!Array.isArray(pts) || pts.length < 2 || pts.some((q) => !Array.isArray(q) || q.length < 3 || q.some((v) => !Number.isFinite(Number(v))))) throw new Error('points must be a list of at least two [x, y, z] positions'); const [x, y, z] = pts[0].map(Number); d.pieces.push(P({ kind: 'road', x, y, z, w: a.width, l: 100, h: 60, bank: a.bank, rails: a.rails, closed: a.closed && pts.length > 2, points: pts.map((q) => [q[0] - x, q[1] - y, q[2] - z]) })); check(d); return `Road with ${pts.length} points added (piece ${d.pieces.length - 1})`; } },
  { id: 'gates', mode: 'rings', title: 'Gates along a road', button: 'Add start, checkpoints and finish', help: 'Turns a road into a race: start, evenly spaced checkpoints, boosts and a finish. Uses the selected road, or the last one.',
    args: [n('count', 'Checkpoints', 4, 1, 40), n('boosts', 'Boosts', 4, 0, 40), { id: 'piece', label: 'Road (piece number)', type: 'number', def: -1, min: -1, max: 1500, hidden: true, help: '-1 = the last road' }],
    run(d, a) {
      const p = (a.piece >= 0 ? d.pieces[a.piece] : null) ?? [...d.pieces].reverse().find((q) => q.kind === 'road'); if (p?.kind !== 'road') throw new Error('Draw a road first');
      const f = roadFrames(p), R = rotation(p), at = (t: number) => { const q = f[Math.max(0, Math.min(f.length - 1, Math.round(t * (f.length - 1))))], w = (v: number[]) => [0, 1, 2].map((k) => R[k * 3] * v[0] + R[k * 3 + 1] * v[1] + R[k * 3 + 2] * v[2]), c0 = w(q.c), t0 = w(q.t); return { x: p.x + c0[0], y: p.y + c0[1], z: p.z + c0[2], rot: Math.atan2(t0[1], t0[0]) / D }; };
      d.zones = d.zones.filter((z) => !['start', 'finish', 'checkpoint'].includes(z.kind) && !/^Road boost/.test(z.name));
      d.zones.push(Z({ kind: 'start', name: 'Start', ...at(p.closed ? 0.02 : 0.03) }));
      for (let i = 0; i < a.count; i++) d.zones.push(Z({ kind: 'checkpoint', name: `Checkpoint ${i + 1}`, order: i + 1, ...at((i + 1) / (a.count + 1)), w: p.w, h: 700 }));
      for (let i = 0; i < a.boosts; i++) d.zones.push(Z({ kind: 'boost', name: `Road boost ${i + 1}`, ...at((i + 0.5) / a.boosts) }));
      d.zones.push(Z({ kind: 'finish', name: 'Finish', ...at(p.closed ? 0.995 : 0.98), w: p.w, h: 700 })); if (p.closed) d.zones[d.zones.length - 1].rot = d.zones.find((z) => z.kind === 'start')!.rot;
      openWorld(d, false); toTrials(d); d.map.killZ = Math.max(-MAP_LIMIT, lowest(d) - 900); check(d); return `Race ready: ${a.count} checkpoints and ${a.boosts} boosts`;
    } },
  { id: 'obstacles', mode: 'rings', title: 'Moving obstacles', button: 'Add obstacles to the road', help: 'Spinners, sliding walls and walls that pop up along a road, for party-game style runs.',
    args: [n('count', 'How many', 5, 1, 30), n('speed', 'Speed', 1, 0.3, 3, 0.1), seed, { id: 'piece', label: 'Road (piece number)', type: 'number', def: -1, min: -1, max: 1500, hidden: true, help: '-1 = the last road' }],
    run(d, a) {
      const p = (a.piece >= 0 ? d.pieces[a.piece] : null) ?? [...d.pieces].reverse().find((q) => q.kind === 'road'); if (p?.kind !== 'road') throw new Error('Draw a road first');
      const f = roadFrames(p), R = rotation(p), random = rng(a.seed), w = (v: number[]) => [0, 1, 2].map((k) => R[k * 3] * v[0] + R[k * 3 + 1] * v[1] + R[k * 3 + 2] * v[2]);
      if (d.pieces.filter(isMoving).length + a.count > 64) throw new Error('64 moving pieces at most');
      for (let i = 0; i < a.count; i++) {
        const q = f[Math.round(((i + 1) / (a.count + 1)) * (f.length - 1))], c0 = w(q.c), t0 = w(q.t), rot = Math.atan2(t0[1], t0[0]) / D - 90, x = p.x + c0[0], y = p.y + c0[1], z = p.z + c0[2], color = PALETTE[(i + 2) % 6], kind = Math.floor(random() * 3), side = w(q.side), sp = a.speed;
        if (kind === 0) d.pieces.push(P({ kind: 'block', x, y, z: z + 15, rot, w: p.w * 0.92, l: 60, h: 100, color, move: { dx: 0, dy: 0, dz: 0, period: 0, phase: 0, axis: 'z', rpm: (i % 2 ? -10 : 10) * sp } }));
        else if (kind === 1) d.pieces.push(P({ kind: 'wall', x: x - side[0] * p.w * 0.3, y: y - side[1] * p.w * 0.3, z, rot, w: p.w * 0.4, l: 70, h: 260, color, move: { dx: side[0] * p.w * 0.6, dy: side[1] * p.w * 0.6, dz: 0, period: 4 / sp, phase: random(), axis: 'z', rpm: 0 } }));
        else d.pieces.push(P({ kind: 'block', x, y, z: z - 5, rot, w: p.w * 0.96, l: 120, h: 220, color, move: { dx: 0, dy: 0, dz: -240, period: 3.2 / sp, phase: random(), axis: 'z', rpm: 0 } })); // a wall that drops into the road
      }
      check(d); return `${a.count} moving obstacles added`;
    } },
  // ---------------- Sports & Goals ----------------
  { id: 'pitch', mode: 'sports', title: 'Pitch maker', button: 'Make the pitch', place: true, help: 'A whole playing field in one go: floor, walls, goals, ball and starts. It replaces nothing, so use it on an empty map.',
    args: [o('sport', 'Kind', 'custom', [['custom', 'Custom'], ['basketball', 'Basketball'], ['tennis', 'Net game'], ['hockey', 'Air hockey'], ['four', 'Four goals'], ['inside', 'Inside out']], 'A preset sets the options below that matter to it'), n('w', 'Width', 6000, 1500, 12000, 100), n('l', 'Length', 8000, 1500, 12000, 100), n('wall', 'Wall height', 1000, 100, 3000, 50), c('curved', 'Curved edges', true), n('goalWidth', 'Goal width', 1700, 200, 6000, 50), n('goalRaise', 'Goal height off the floor', 0, 0, 2500, 50), o('ball', 'Ball', 'normal', BALL_PRESETS.map((b) => [b.id, b.name]))],
    run(d, a) {
      const s = a.sport as string, pc: Piece[] = [], zn: Zone[] = [], W = a.w, L = a.l, edge = a.curved && s !== 'hockey' ? 600 : 0, H = a.wall, color = { basketball: '#d9a066', tennis: '#5b8f6a', hockey: '#dbeafe' }[s] ?? '#86c89a';
      pc.push(block(0, 0, -60, W + 200, L + 200, 60, { color }));
      const wall = (x: number, y: number, rot: number, len: number) => { if (edge) pc.push(P({ kind: 'curve', x, y, z: 0, rot, w: len, l: edge, h: Math.min(H, edge * 1.4), color: '#cbd5e1' })); };
      wall(0, L / 2 - edge / 2, 0, W); wall(0, -L / 2 + edge / 2, 180, W); wall(W / 2 - edge / 2, 0, -90, L); wall(-W / 2 + edge / 2, 0, 90, L);
      for (const k of [-1, 1]) pc.push(block(0, k * (L / 2 + 50), 0, W + 200, 100, H, { color: '#cbd5e1' }), block(k * (W / 2 + 50), 0, 0, 100, L + 200, H, { color: '#cbd5e1' }));
      const goal = (x: number, y: number, rot: number, team: number, extra: Partial<Zone> = {}) => zn.push(Z({ kind: 'goal', name: `${team ? 'Orange' : 'Blue'} scores`, x, y, z: a.goalRaise, rot, w: a.goalWidth, l: 420, h: 640, team, ...extra }));
      let ball = a.ball as string, by = 0;
      if (s === 'basketball') {
        ball = ball === 'normal' ? 'bouncy' : ball; const r = Math.max(420, Math.min(900, a.goalWidth / 2.5)), z = Math.max(450, a.goalRaise);
        for (const k of [-1, 1]) { const y = k * (L / 2 - edge - r / 2 - 80); pc.push(ringAt([0, y, z], 90, 90, r + 180, { color: '#f97316' }), block(0, k * (L / 2 - edge - 20), z - 150, r + 900, 60, 800, { color: '#f1f5f9' })); zn.push(Z({ kind: 'goal', name: `${k > 0 ? 'Blue' : 'Orange'} scores`, x: 0, y, z: z - 130, rot: 90, w: r * 0.75, l: r * 0.75, h: 90, team: k > 0 ? 0 : 1, worth: 2 })); }
      } else if (s === 'inside') { pc.push(block(0, 0, 0, a.goalWidth + 100, 60, 700, { color: '#f1f5f9' })); goal(0, -260, 90, 0); goal(0, 260, 90, 1); by = -L * 0.28; }
      else if (s === 'tennis') { pc.push(block(0, 0, 0, W, 40, 320, { color: '#f8fafc' })); goal(0, L / 4, 90, 0, { w: W - edge * 2 - 200, l: L / 2 - edge - 300, h: 60, z: 0 }); goal(0, -L / 4, 90, 1, { w: W - edge * 2 - 200, l: L / 2 - edge - 300, h: 60, z: 0 }); if (ball === 'normal') ball = 'beach'; }
      else { goal(0, L / 2 - 230 - edge / 3, 90, 0); goal(0, -L / 2 + 230 + edge / 3, -90, 1); if (s === 'four') { goal(W / 2 - 230 - edge / 3, 0, 0, 0); goal(-W / 2 + 230 + edge / 3, 0, 180, 1); } if (s === 'hockey' && ball === 'normal') ball = 'puck'; }
      const bp: BallProps = clampBall({ ...BALL_PRESETS.find((b) => b.id === ball)?.props }); zn.push(Z({ kind: 'ball', name: 'Ball', x: 0, y: by, z: s === 'tennis' ? 900 : 0, ball: bp, ...(s === 'tennis' ? { hover: true } : {}) }));
      zn.push(Z({ kind: 'start', name: 'Blue start', x: 0, y: -L * 0.36, z: 0, rot: 90 }), Z({ kind: 'start', name: 'Orange start', x: 0, y: L * 0.36, z: 0, rot: -90 }));
      for (const x of [-1, 1]) for (const y of [-1, 1]) zn.push(Z({ kind: 'boost', name: 'Boost', x: x * (W / 2 - edge - 300), y: y * (L / 2 - edge - 300), z: 0 }));
      d.pieces.push(...place(pc, a.x, a.y, a.z, 0)); d.zones.push(...place(zn, a.x, a.y, a.z, 0)); openWorld(d, false); d.map.mode = 'mini'; d.map.rules.game = 'goals'; d.map.killZ = Math.min(d.map.killZ, a.z - 800); check(d);
      return `${s === 'custom' ? 'Pitch' : s[0].toUpperCase() + s.slice(1) + ' pitch'} added, set up as a goal rush. Set the mode to Default for free play`;
    } },
  { id: 'hoop', mode: 'sports', title: 'Hoop goal', button: 'Add a hoop', place: true, help: 'A flat hoop with a goal inside it. The ball has to drop through.',
    args: [n('size', 'Hoop size', 700, 350, 3000, 50), n('height', 'Height', 700, 100, 4000, 50), o('team', 'Scores for', '0', [['0', 'Blue'], ['1', 'Orange']]), n('worth', 'Points', 1, 1, 100)],
    run(d, a) { const p = [a.x, a.y, a.z + a.height], r = (a.size - 180) * 0.75, team = Number(a.team); d.pieces.push(ringAt(p, 90, 90, a.size, { color: team ? '#f97316' : '#2f7cf6' })); d.zones.push(Z({ kind: 'goal', name: freshName(d, 'Hoop'), x: p[0], y: p[1], z: p[2] - 45, rot: 90, w: r, l: r, h: 90, team, worth: a.worth })); check(d); return 'Hoop added'; } },
  { id: 'turn_copy', mode: 'sports', title: 'Fair sides', button: 'Copy to the other side', help: 'Build one half, then copy it turned around the middle of the map, so both teams get exactly the same. Goals and starts swap teams.',
    args: [o('sides', 'Sides', '2', [['2', 'Two teams (half turn)'], ['4', 'Four sides (quarter turns)']])],
    run(d, a) {
      const k = Number(a.sides), pc = d.pieces.slice(), zn = d.zones.filter((z) => Math.hypot(z.x, z.y) > 60); let made = 0;
      for (let i = 1; i < k; i++) { const deg = (360 / k) * i;
        for (const p of place(pc, 0, 0, 0, deg)) if (!d.pieces.some((q) => q.kind === p.kind && Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) < 5 && q.w === p.w && q.l === p.l && (Math.abs((q.rot - p.rot + 360) % 180) < 1 || q.kind === 'pillar' || q.kind === 'sphere'))) { d.pieces.push(P(p)); made++; }
        for (const z of place(zn, 0, 0, 0, deg)) if (!d.zones.some((q) => q.kind === z.kind && Math.hypot(q.x - z.x, q.y - z.y, q.z - z.z) < 5)) { if (z.kind === 'goal' && (k === 2 || i < 3)) z.team = z.team ? 0 : 1; z.name = freshName(d, zoneName(z.kind)); d.zones.push(Z(z)); made++; } }
      check(d); return made ? `${made} things copied` : 'Both sides already match';
    } },
  // ---------------- Party Arenas ----------------
  { id: 'sumo', mode: 'party', title: 'Sumo platform', button: 'Make the platform', place: true, help: 'A round platform over a drop or a lake of lava. Last car standing wins, against bots.',
    args: [n('size', 'Width', 4200, 1200, 12000, 100), n('tiers', 'Lower steps', 0, 0, 4, 1, 'Wider rings below, for a second chance'), n('rivals', 'Bots', 5, 1, 7), c('lava', 'Lava below', true), c('sweeper', 'Spinning sweeper', false)],
    run(d, a) {
      const pc: Piece[] = [P({ kind: 'pillar', x: 0, y: 0, z: -120, w: a.size, l: a.size, h: 120, color: '#e2e8f0' })], cars = a.rivals + 1;
      for (let i = 1; i <= a.tiers; i++) { const w = Math.min(12000, a.size + i * 1300); pc.push(P({ kind: 'pillar', x: 0, y: 0, z: -120 - i * 260, w, l: w, h: 140, color: PALETTE[i] })); }
      if (a.lava) { const w = Math.min(12000, a.size + a.tiers * 1300 + 3500); pc.push(P({ kind: 'pillar', x: 0, y: 0, z: -900 - a.tiers * 260, w, l: w, h: 200, color: '#ff5a1f', lava: true })); }
      if (a.sweeper) pc.push(block(0, 0, 25, a.size * 0.8, 70, 90, { color: '#f472b6', move: { dx: 0, dy: 0, dz: 0, period: 0, phase: 0, axis: 'z', rpm: 5 } }));
      d.pieces.push(...place(pc, a.x, a.y, a.z, 0)); d.zones = d.zones.filter((z) => z.kind !== 'start');
      for (let i = 0; i < cars; i++) { const t = (i / cars) * 360 - 90; d.zones.push(Z({ kind: 'start', name: `Start ${i + 1}`, x: a.x + Math.cos(t * D) * a.size * 0.36, y: a.y + Math.sin(t * D) * a.size * 0.36, z: a.z, rot: t + 180 })); }
      openWorld(d, false); d.map.mode = 'mini'; d.map.rules.game = 'sumo'; d.map.rules.rivals = a.rivals; d.map.killZ = a.z - 1500 - a.tiers * 260; check(d); return `Sumo platform ready with ${a.rivals} bots`;
    } },
  { id: 'knockout', mode: 'party', title: 'Knockout arena', button: 'Make the arena', place: true, help: 'A platform for Knockout: dodge into cars to send them flying. The red spikes cost a life.',
    args: [c('spikes', 'Spikes', true), n('size', 'Width', 5200, 3000, 9000, 100), { id: 'shape', label: 'Shape', type: 'select', options: [['disc', 'Disc'], ['cross', 'Crossing'], ['steps', 'Hill']], def: 'disc' }, n('rivals', 'Bots', 5, 1, 7)],
    run(d, a) {
      const s = a.size, pc: Piece[] = [], z: Partial<Zone>[] = [], spike = (x: number, y: number, h = 0) => pc.push(P({ kind: 'pillar', x, y, z: h, w: 130, l: 130, h: 330, color: '#ef4444', lava: true })), ring = (k: number, r: number, f: (x: number, y: number, deg: number) => void, off = 0) => { for (let i = 0; i < k; i++) { const t = (i / k) * 360 + off; f(Math.cos(t * D) * r, Math.sin(t * D) * r, t); } };
      if (a.shape === 'cross') {
        const w = s * 0.42; pc.push(block(0, 0, -120, w, s, 120, { color: '#e2e8f0' }), block(-(w / 2 + (s - w) / 4), 0, -120, (s - w) / 2, w, 120, { color: '#cbd5e1' }), block(w / 2 + (s - w) / 4, 0, -120, (s - w) / 2, w, 120, { color: '#cbd5e1' }));
        pc.push(P({ kind: 'pillar', x: 0, y: 0, z: 0, w: 420, l: 420, h: 260, color: '#7dd3fc' })); if (a.spikes) ring(4, w * 0.62, (x, y) => spike(x * 1.12, y * 1.12, -330), 45);
        ring(4, s * 0.42, (x, y, t) => z.push({ kind: 'boost', name: 'Boost', x, y, z: 0, power: 50, rot: t }));
      } else {
        pc.push(P({ kind: 'pillar', x: 0, y: 0, z: -120, w: s, l: s, h: 120, color: '#e2e8f0' }));
        if (a.shape === 'steps') { pc.push(P({ kind: 'sphere', x: 0, y: 0, z: 0, w: s * 0.5, l: s * 0.5, h: 260, color: '#fcd34d' })); if (a.spikes) ring(4, s * 0.4, (x, y) => spike(x, y), 45); z.push({ kind: 'boost', name: 'Boost', x: 0, y: 0, z: 255, power: 100 }); }
        else { ring(3, s * 0.2, (x, y, t) => pc.push(P({ kind: 'wall', x, y, z: 0, w: 620, l: 110, h: 220, rot: t + 90, color: '#7dd3fc' }))); if (a.spikes) ring(6, s * 0.5 + 60, (x, y) => spike(x, y, -80), 30); ring(3, s * 0.33, (x, y) => z.push({ kind: 'boost', name: 'Boost', x, y, z: 0, power: 50 }), 60); }
      }
      d.pieces.push(...place(pc, a.x, a.y, a.z, 0)); d.zones = d.zones.filter((q) => q.kind !== 'start');
      const starts = a.shape === 'cross' ? [[0, 0.4], [0, -0.4], [0.4, 0], [-0.4, 0], [0.1, 0.27], [-0.1, -0.27], [0.27, -0.1], [-0.27, 0.1]] : Array.from({ length: 8 }, (_, i) => [Math.cos(i * 45 * D - 1.18) * 0.38, Math.sin(i * 45 * D - 1.18) * 0.38]);
      for (const [i, [x, y]] of starts.entries()) z.push({ kind: 'start', name: `Start ${i + 1}`, x: x * s, y: y * s, z: 0, rot: (Math.atan2(-y, -x) * 180) / Math.PI });
      for (const q of z) d.zones.push(Z({ ...q, name: q.kind === 'start' ? q.name : freshName(d, q.name!), x: a.x + q.x!, y: a.y + q.y!, z: a.z + q.z! }));
      openWorld(d, false); d.map.mode = 'mini'; d.map.rules.game = 'knockout'; d.map.rules.rivals = a.rivals; d.map.rules.roundTime = 150; d.map.killZ = a.z - 1500; check(d); return `Knockout arena ready with ${a.rivals} bots`;
    } },
  { id: 'bullet', mode: 'party', title: 'Bullet Ball arena', button: 'Make the arena', place: true, help: 'A walled floor with one ball that hunts a car at a time. Dodge into it to send it on, backflip to freeze it.',
    args: [n('size', 'Width', 5400, 3000, 9000, 100), { id: 'shape', label: 'Shape', type: 'select', options: [['round', 'Round'], ['square', 'Square'], ['pillars', 'Pillars to hide behind']], def: 'round' }, n('rivals', 'Bots', 7, 1, 7)],
    run(d, a) {
      const s = a.size, pc: Piece[] = [], glass = { h: 700, color: '#7dd3fc' }, square = a.shape === 'square';
      if (square) { pc.push(block(0, 0, -120, s, s, 120, { color: '#e2e8f0' })); for (const [x, y, r] of [[0, 1, 0], [0, -1, 0], [1, 0, 90], [-1, 0, 90]]) pc.push(P({ kind: 'wall', x: x * (s / 2 + 40), y: y * (s / 2 + 40), z: -60, w: s + 160, l: 80, rot: r, ...glass })); }
      else { pc.push(P({ kind: 'pillar', x: 0, y: 0, z: -120, w: s, l: s, h: 120, color: '#e2e8f0' })); const k = 20, r = s / 2 - 60; for (let i = 0; i < k; i++) { const t = (i / k) * 360; pc.push(P({ kind: 'wall', x: Math.cos(t * D) * r, y: Math.sin(t * D) * r, z: -60, w: Math.ceil(2 * (r + 40) * Math.tan(Math.PI / k) + 20), l: 80, rot: t + 90, ...glass })); } }
      if (a.shape === 'pillars') for (let i = 0; i < 5; i++) { const t = i * 72 * D; pc.push(P({ kind: 'pillar', x: Math.cos(t) * s * 0.21, y: Math.sin(t) * s * 0.21, z: 0, w: 330, l: 330, h: 520, color: '#c4b5fd' })); }
      d.pieces.push(...place(pc, a.x, a.y, a.z, 0)); d.zones = d.zones.filter((q) => q.kind !== 'start' && !q.main);
      for (let i = 0; i < 8; i++) { const t = (i * 45 + 22.5) * D, r = s * (square ? 0.4 : 0.37), x = Math.cos(t) * r, y = Math.sin(t) * r; d.zones.push(Z({ kind: 'start', name: `Start ${i + 1}`, x: a.x + x, y: a.y + y, z: a.z, rot: (Math.atan2(-y, -x) * 180) / Math.PI })); }
      openWorld(d, true); d.zones.push(Z({ kind: 'ball', name: 'Main ball', main: true, x: a.x, y: a.y, z: a.z + 520, hover: true, ball: { color: '#f43f5e', radius: 80 } as Zone['ball'] }));
      d.map.mode = 'mini'; d.map.rules.game = 'bullet'; d.map.rules.rivals = a.rivals; d.map.rules.lives = 1; d.map.rules.roundTime = 180; d.map.killZ = a.z - 1200; check(d); return `Bullet Ball arena ready with ${a.rivals} bots`;
    } },
  { id: 'building', mode: 'party', title: 'Building maker', button: 'Make a building', place: true, help: 'A walled building full of rooms joined by doorways, with things to hide behind. Every room can be reached.',
    args: [n('cols', 'Rooms across', 4, 1, 8), n('rows', 'Rooms deep', 4, 1, 8), n('room', 'Room size', 1100, 600, 3000, 50), n('height', 'Wall height', 520, 200, 2000, 20), n('open', 'Extra doorways', 35, 0, 100, 5, '%'), c('furniture', 'Furniture', true), c('spots', 'Hiding spots', true), seed],
    run(d, a) {
      const random = rng(a.seed), S = a.room, X = (i: number) => (i - (a.cols - 1) / 2) * S, Y = (j: number) => (j - (a.rows - 1) / 2) * S, pc: Piece[] = [], zn: Zone[] = [], T = 60, door = Math.min(420, S * 0.45), wallC = '#e7d8c3';
      pc.push(block(0, 0, -60, a.cols * S + 1800, a.rows * S + 1800, 60, { color: '#8fae7e' }));
      // rooms joined by a random tree, plus some extra doors
      const link = new Set<string>(), seen = new Set(['0,0']), stack = [[0, 0]]; const nb = ([i, j]: number[]) => [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]].filter(([p, q]) => p >= 0 && q >= 0 && p < a.cols && q < a.rows), key = (p: number[], q: number[]) => [p.join(), q.join()].sort().join('|');
      while (stack.length) { const at = stack[stack.length - 1], next = nb(at).filter((q) => !seen.has(q.join())); if (!next.length) { stack.pop(); continue; } const q = next[Math.floor(random() * next.length)]; link.add(key(at, q)); seen.add(q.join()); stack.push(q); }
      const wall = (x: number, y: number, along: boolean, gap: boolean) => { // `along` = runs along x
        const side = (S + T - door) / 2, put = (off: number, len: number, z: number, h: number) => pc.push(block(along ? x + off : x, along ? y : y + off, z, along ? len : T, along ? T : len, h, { color: wallC }));
        if (!gap) { put(0, S + T, 0, a.height); return; }
        put(-(door + side) / 2, side, 0, a.height); put((door + side) / 2, side, 0, a.height); if (a.height > 260) put(0, door, 200, a.height - 200);
      };
      for (let i = 0; i < a.cols; i++) for (let j = 0; j < a.rows; j++) {
        if (i + 1 < a.cols) { const k = key([i, j], [i + 1, j]); wall(X(i) + S / 2, Y(j), false, link.has(k) || random() * 100 < a.open); }
        if (j + 1 < a.rows) { const k = key([i, j], [i, j + 1]); wall(X(i), Y(j) + S / 2, true, link.has(k) || random() * 100 < a.open); }
        const mid = Math.floor(a.cols / 2), midR = Math.floor(a.rows / 2);
        if (!i) wall(X(0) - S / 2, Y(j), false, j === midR); if (i === a.cols - 1) wall(X(i) + S / 2, Y(j), false, j === midR);
        if (!j) wall(X(i), Y(0) - S / 2, true, i === mid); if (j === a.rows - 1) wall(X(i), Y(j) + S / 2, true, i === mid);
        const cx = random() < 0.5 ? -1 : 1, cy = random() < 0.5 ? -1 : 1, q = S / 2 - 190;
        if (a.furniture) { const f = Math.floor(random() * 3), color = ['#b45309', '#0e7490', '#7c3aed'][f]; if (f === 0) pc.push(block(X(i) - cx * q, Y(j) - cy * q, 0, 220, 220, 130, { color })); else if (f === 1) pc.push(block(X(i) + cx * (q - 170), Y(j) + cy * q, 0, 50, 260, 170, { color })); else pc.push(P({ kind: 'pillar', x: X(i) - cx * q, y: Y(j) - cy * q, z: 0, w: 200, l: 200, h: 180, color })); }
        if (a.spots) zn.push(Z({ kind: 'hide', name: freshName({ ...d, zones: [...d.zones, ...zn] }, 'Room'), x: X(i) + cx * q, y: Y(j) + cy * q, z: 0 }));
      }
      if (!d.zones.some((z) => z.kind === 'start')) for (let i = 0; i < 6; i++) zn.push(Z({ kind: 'start', name: `Start ${i + 1}`, x: (i - 2.5) * 240, y: -a.rows * S * 0.5 - 520, z: 0, rot: 90 }));
      d.pieces.push(...place(pc, a.x, a.y, a.z, 0)); d.zones.push(...place(zn, a.x, a.y, a.z, 0)); openWorld(d, false); d.map.mode = 'hide'; d.map.killZ = Math.min(d.map.killZ, a.z - 700); check(d); return `Building with ${a.cols * a.rows} rooms added`;
    } },
  { id: 'scatter', mode: 'party', title: 'Scatter cover', button: 'Scatter', place: true, help: 'Fills an area with crates, pillars and walls that never touch each other or block a start.',
    args: [n('count', 'How many', 20, 1, 200), n('area', 'Across', 5000, 500, 24000, 100), o('kind', 'What', 'mix', [['mix', 'A mix'], ['crate', 'Crates'], ['pillar', 'Pillars'], ['wall', 'Walls']]), seed],
    run(d, a) {
      const random = rng(a.seed), busy = [...d.pieces.filter((p) => p.z + p.h > a.z + 20 && p.z < a.z + 600 && p.kind !== 'road').map((p) => [p.x, p.y, Math.min(Math.hypot(p.w, p.l) / 2, 900)]), ...d.zones.map((z) => [z.x, z.y, 260])]; let made = 0;
      for (let t = 0; t < a.count * 40 && made < a.count; t++) {
        const x = a.x + (random() - 0.5) * a.area, y = a.y + (random() - 0.5) * a.area, k = a.kind === 'mix' ? ['crate', 'pillar', 'wall'][Math.floor(random() * 3)] : a.kind, s = 0.7 + random() * 0.9;
        const p = k === 'crate' ? block(x, y, a.z, 300 * s, 300 * s, 200 * s, { rot: Math.floor(random() * 90), color: '#c08457' }) : k === 'pillar' ? P({ kind: 'pillar', x, y, z: a.z, w: 230 * s, l: 230 * s, h: 520 * s, color: '#94a3b8' }) : P({ kind: 'wall', x, y, z: a.z, w: 800 * s, l: 80, h: 280, rot: Math.floor(random() * 12) * 15, color: '#64748b' });
        const r = Math.hypot(p.w, p.l) / 2; if (busy.some((b) => Math.hypot(b[0] - x, b[1] - y) < b[2] + r + 160)) continue; busy.push([x, y, r]); d.pieces.push(p); made++;
      }
      check(d); return made < a.count ? `${made} placed. There was no room for more` : `${made} placed`;
    } },
  { id: 'hiding_spots', mode: 'party', title: 'Find hiding spots', button: 'Find them for me', help: 'Searches the whole map for tucked-away places a car can reach and marks them for the bots.', args: [n('count', 'How many', 10, 1, 40), seed],
    run(d, a, ctx) { const nav = navOf(d, ctx.assets), random = rng(a.seed); if (nav.nodes.length < 30) throw new Error('No ground a car can reach from the Start. Add some, or move the Start onto it'); const l = tuckedSpots(nav, a.count, random); for (const i of l) { const q = nav.nodes[i]; d.zones.push(Z({ kind: 'hide', name: freshName(d, 'Hiding spot'), x: q.x, y: q.y, z: q.z })); } check(d); return `${l.length} hiding spots marked`; } },
  { id: 'lava_floor', mode: 'party', title: 'The floor is lava', button: 'Add a lava floor', place: true, help: 'A sheet of lava at this height. Touching it sends you back, or knocks you out in Sumo and Survive.', args: [n('size', 'Across', 9000, 500, 12000, 100)],
    run(d, a) { d.pieces.push(block(a.x, a.y, a.z - 20, a.size, a.size, 24, { color: '#ff5a1f', lava: true })); check(d); return 'Lava floor added'; } },
  // ---------------- Twists ----------------
  ...TWISTS.map((t): Command => ({ id: `twist_${t.id}`, mode: 'twists', title: t.label, button: 'toggle', help: t.help, args: [c('on', 'On', true), n('value', t.unit || 'Amount', t.def, t.min, t.max, t.step)], run(d, a) { const w = setTwist(d.map.twists, t.id, a.on ? a.value : null); if (w) d.map.twists = w; else delete d.map.twists; return `${t.label}: ${a.on ? `on${t.unit ? ` (${a.value} ${t.unit})` : ''}` : 'off'}`; } })),
  // ---------------- anything ----------------
  { id: 'add_piece', mode: 'any', title: 'Add a shape', place: true, help: 'One solid shape. x, y is its middle and z its underside; facing turns it. w is across, l along, h up.', args: [o('kind', 'Shape', 'block', PIECE_KINDS.map((k) => [k.kind, `${k.name}: ${k.help}`])), n('w', 'Width', 0, 0, 12000, 1, '0 = the usual size'), n('l', 'Length', 0, 0, 12000), n('h', 'Height', 0, 0, 12000), { id: 'color', label: 'Colour #rrggbb', type: 'text' }, c('lava', 'Hurts to touch', false), { id: 'more', label: 'Other fields', type: 'json', help: 'Object with pitch, roll, ghost, move {dx,dy,dz,period,phase,axis,rpm}, points, closed, rails, bank' }],
    run(d, a) { const k = PIECE_KINDS.find((q) => q.kind === a.kind)!; d.pieces.push(P({ ...(a.more ?? {}), kind: k.kind, x: a.x, y: a.y, z: a.z, rot: a.facing, w: a.w || k.w, l: a.l || k.l, h: a.h || k.h, color: a.color, lava: a.lava })); check(d); return `${k.name} added (piece ${d.pieces.length - 1})`; } },
  { id: 'add_zone', mode: 'any', title: 'Add a gameplay zone', place: true, help: 'One start, checkpoint, goal, ball and so on. facing is its direction: 0 = +x, 90 = +y.', args: [o('kind', 'Kind', 'checkpoint', ZONE_KINDS.map((k) => [k.kind, `${k.name}: ${k.help}`])), { id: 'name', label: 'Name', type: 'text' }, { id: 'more', label: 'Other fields', type: 'json', help: 'Object with w, l, h, order, power, angle, target, team, worth, fly, hover, every, max, ball {radius,mass,bounce,friction,drag,maxSpeed,hit,gravity,color}' }],
    run(d, a) { const k = ZONE_KINDS.find((q) => q.kind === a.kind)!; d.zones.push(Z({ order: nextOrder(d), ...(a.more ?? {}), kind: k.kind, name: a.name || freshName(d, k.name), x: a.x, y: a.y, z: a.z, rot: a.facing })); check(d); return `${k.name} added (zone ${d.zones.length - 1})`; } },
  { id: 'edit', mode: 'any', title: 'Change something', help: 'Change fields of one piece or zone. Use the number from describe_map.', args: [o('list', 'List', 'pieces', [['pieces', 'pieces'], ['zones', 'zones']]), n('index', 'Number', 0, 0, 1500), { id: 'set', label: 'New values', type: 'json', help: 'Object with the fields to change' }],
    run(d, a) { const l = d[a.list as 'pieces' | 'zones'], it = l[a.index]; if (!it) throw new Error(`There is no ${a.list.slice(0, -1)} ${a.index}`); if (!a.set || typeof a.set !== 'object') throw new Error('set must be an object'); const next = { ...it, ...a.set }; l[a.index] = (a.list === 'pieces' ? P(next as Piece) : Z(next as Zone)) as never; return `Changed ${a.list.slice(0, -1)} ${a.index}`; } },
  { id: 'remove', mode: 'any', title: 'Remove things', help: 'Remove pieces and zones by number. The numbers after them move down.', args: [{ id: 'pieces', label: 'Piece numbers', type: 'json', def: [] }, { id: 'zones', label: 'Zone numbers', type: 'json', def: [] }],
    run(d, a) { const p = new Set<number>(a.pieces ?? []), z = new Set<number>(a.zones ?? []), before = d.pieces.length + d.zones.length; d.pieces = d.pieces.filter((_, i) => !p.has(i)); if (d.zones.some((q, i) => q.main && z.has(i))) d.map.ball = false; d.zones = d.zones.filter((_, i) => !z.has(i)); return `Removed ${before - d.pieces.length - d.zones.length}`; } },
  { id: 'take_apart', mode: 'any', title: 'Take the stadium apart', help: 'Turns the built-in stadium into ordinary pieces and zones of the same shape: floor, ceiling, walls, corners, goals and boost pads. Each can then be moved, resized, painted or removed. Bots and matches keep working.', args: [],
    run(d) { if (d.map.base !== 'arena') throw new Error('This map has no built-in stadium to take apart'); const s = stadiumLayout(); d.pieces.push(...s.pieces.map((p) => P(p))); d.zones.push(...s.zones.map((z) => Z({ ...z, name: d.zones.some((q) => q.name === z.name) ? freshName(d, z.name!) : z.name }))); d.map.base = 'open'; d.map.pitch = true; check(d); return 'The stadium is now separate parts. Click any of them to change it.'; } },
  { id: 'set_map', mode: 'any', title: 'Map settings', help: 'World, sky, game mode and rules. Only the fields you give are changed.', args: [{ id: 'name', label: 'Name', type: 'text' }, { id: 'map', label: 'Settings', type: 'json', help: `Object with base ("arena" stadium or "open" world), sky (night, day, sunset), killZ, ball (main ball on or off), freeBoost (unlimited boost), mode (${GAME_MODES.map((g) => g.id).join(', ')}), rules {role: seek|hide, hiders, hideTime, roundTime, game: coins|survive|goals|sumo, rivals}` }],
    run(d, a) { if (a.name) d.name = String(a.name).slice(0, 60); if (a.map) d.map = clampMap({ ...d.map, ...a.map, rules: { ...d.map.rules, ...(a.map.rules ?? {}) } }, d.zones); return `${d.name}: ${d.map.base === 'open' ? 'open world' : 'stadium'}, ${GAME_MODES.find((g) => g.id === d.map.mode)!.name}`; } },
  { id: 'clear', mode: 'any', title: 'Empty the map', help: 'Removes every piece, zone and twist. World and sky stay.', args: [], run(d) { d.pieces = []; d.zones = []; delete d.map.twists; delete d.map.freeBoost; d.map.killZ = -3000; return 'Map emptied'; } },
];
const zoneName = (k: string) => ZONE_KINDS.find((z) => z.kind === k)!.name;

/** Fill in defaults and check the values; throws with a plain message when something is wrong. */
export function readArgs(cmd: Command, raw: Record<string, unknown> = {}): Record<string, any> {
  const out: Record<string, any> = {}, num = (id: string, v: unknown, lo: number, hi: number) => { const x = Number(v); if (!Number.isFinite(x)) throw new Error(`${id} must be a number`); return Math.max(lo, Math.min(hi, x)); };
  if (cmd.place) { for (const k of ['x', 'y', 'z']) out[k] = num(k, raw[k] ?? 0, -MAP_LIMIT, MAP_LIMIT); out.facing = num('facing', raw.facing ?? 90, -3600, 3600); }
  for (const a of cmd.args) {
    const v = raw[a.id] ?? a.def;
    if (a.type === 'number') out[a.id] = num(a.id, v ?? 0, a.min ?? -Infinity, a.max ?? Infinity);
    else if (a.type === 'select') { if (!a.options!.some(([k]) => k === String(v))) throw new Error(`${a.id} must be one of ${a.options!.map(([k]) => k).join(', ')}`); out[a.id] = String(v); }
    else if (a.type === 'check') out[a.id] = v === true || v === 'true';
    else out[a.id] = v;
  }
  const extra = Object.keys(raw).filter((k) => !(k in out) && !['x', 'y', 'z', 'facing'].includes(k)); if (extra.length) throw new Error(`Unknown setting: ${extra.join(', ')}`);
  return out;
}
/** Run a command on a map. Nothing changes if it fails. */
export function run(d: Draft, id: string, raw?: Record<string, unknown>, ctx: Ctx = {}): string {
  const cmd = COMMANDS.find((q) => q.id === id); if (!cmd) throw new Error(`Unknown command: ${id}`);
  const work = structuredClone({ name: d.name, physics: d.physics, map: d.map, pieces: d.pieces, zones: d.zones }), msg = cmd.run(work, readArgs(cmd, raw), ctx), r = (v: number) => Math.round(v * 100) / 100 + 0;
  work.map = clampMap(work.map, work.zones);
  work.pieces = work.pieces.map((p) => clampPiece({ ...p, x: r(p.x), y: r(p.y), z: r(p.z), rot: r(p.rot), pitch: r(p.pitch), roll: r(p.roll), w: r(p.w), l: r(p.l), h: r(p.h), ...(p.points ? { points: p.points.map((q) => q.map(r)) } : {}), ...(p.move ? { move: { ...p.move, dx: r(p.move.dx), dy: r(p.move.dy), dz: r(p.move.dz), period: r(p.move.period), phase: r(p.move.phase) } } : {}) }));
  work.zones = work.zones.map((z) => clampZone({ ...z, x: r(z.x), y: r(z.y), z: r(z.z), rot: r(z.rot), w: r(z.w), l: r(z.l), h: r(z.h) }));
  Object.assign(d, work); return msg;
}

/** The map in words and numbers, for programs and AI helpers. */
export function describe(d: Draft) {
  const r = (v: number) => Math.round(v), size = (i: Piece | Zone) => [r(i.w), r(i.l), r(i.h)];
  return { name: d.name, map: d.map, physics: d.physics, pieces: d.pieces.map((p, i) => ({ i, kind: p.kind, at: [r(p.x), r(p.y), r(p.z)], rot: r(p.rot), size: size(p), ...(p.pitch ? { pitch: r(p.pitch) } : {}), ...(p.roll ? { roll: r(p.roll) } : {}), ...(p.lava ? { lava: true } : {}), ...(p.ghost ? { ghost: true } : {}), ...(isMoving(p) ? { move: p.move } : {}), ...(p.part ? { part: p.part } : {}), ...(p.points ? { points: p.points.length } : {}) })),
    zones: d.zones.map((z, i) => ({ i, kind: z.kind, name: z.name, at: [r(z.x), r(z.y), r(z.z)], rot: r(z.rot), size: size(z), ...(z.order ? { order: z.order } : {}), ...(z.team !== undefined ? { team: z.team } : {}), ...(z.main ? { main: true } : {}), ...(z.target ? { target: z.target } : {}) })) };
}
/** Things that would stop the map from playing properly. */
export function problems(d: Draft, ctx: Ctx = {}): string[] {
  const out: string[] = [], has = (k: string) => d.zones.some((z) => z.kind === k), m = d.map.mode, g = d.map.rules.game;
  if (m === 'trials') { if (!has('start')) out.push('Time trial without a Start'); if (!has('finish')) out.push('Time trial without a Finish'); }
  if (m === 'mini' && g === 'coins' && !has('coin')) out.push('Coin game without coins'); if (m === 'mini' && g === 'survive' && !has('ballspawn')) out.push('Survive needs ball spawners'); if (m === 'mini' && g === 'goals' && d.map.base === 'open' && !has('goal')) out.push('Goal rush without a goal'); if (m === 'mini' && g === 'goals' && !has('ball') && !d.map.ball) out.push('Goal rush without a ball');
  for (const z of d.zones) if (z.kind === 'teleport' && !d.zones.some((q) => q !== z && q.name === z.target)) out.push(`Teleport "${z.name}" leads nowhere`);
  for (const p of d.pieces) if (!p.ghost && p.kind !== 'mesh') { const t = orientedTriangles(p); for (let i = 0; i < t.length; i += 3) if (Math.max(Math.abs(t[i] + p.x), Math.abs(t[i + 1] + p.y), Math.abs(t[i + 2] + p.z)) > 20000) { out.push(`A ${p.kind} reaches past the edge of the world`); break; } }
  const nav = navOf(d, ctx.assets), floor = (z: Zone) => nav.nearest(z.x, z.y, z.z, 500);
  if (d.map.base === 'open' && nav.nodes.length < 4) out.push('No solid ground under the Start');
  else if (!d.zones.some((z) => ['launch', 'teleport'].includes(z.kind))) for (const z of d.zones) if (['checkpoint', 'finish', 'coin', 'hide'].includes(z.kind) && !z.fly && floor(z) < 0) out.push(`${z.name} can't be driven to from the Start (fine if it needs a jump)`);
  return out;
}

// Maps that come with the game. They're ordinary mods: load one, open the editor and take it apart.
import { clampPiece, clampZone, type MapInfo, type Piece, type Zone } from './pieces.ts';

export interface BuiltInMap { id: string; name: string; blurb: string; map: MapInfo; pieces: Piece[]; zones: Zone[]; script: string; }
const P = (p: Partial<Piece>) => clampPiece(p), Z = (z: Partial<Zone>) => clampZone(z);
const deck = (x: number, y: number, z: number, w: number, l: number, extra: Partial<Piece> = {}) => P({ kind: 'block', x, y, z: z - 60, w, l, h: 60, ...extra });

/** Skyline Run: a time trial above the clouds. Road, spinner, launch gap, lifts, half pipe, tube, ring finish. */
function skyline(): BuiltInMap {
  const pieces: Piece[] = [], zones: Zone[] = [], N = 90; // north = +y
  const blue = '#93c5fd', white = '#e2e8f0', pink = '#f9a8d4', gold = '#fbbf24', violet = '#c4b5fd';
  // 1. Start straight, with a chicane
  pieces.push(deck(0, 2000, 0, 1400, 5200, { color: white }));
  pieces.push(P({ kind: 'wall', x: -350, y: 1600, z: 0, w: 700, l: 80, h: 220, color: blue }), P({ kind: 'wall', x: 350, y: 2900, z: 0, w: 700, l: 80, h: 220, color: blue }));
  zones.push(Z({ kind: 'start', name: 'Start', x: 0, y: -200, z: 0, rot: N }), Z({ kind: 'boost', name: 'Boost A', x: 0, y: 800, z: 0 }));
  // 2. Spinner platform
  pieces.push(P({ kind: 'pillar', x: 0, y: 5800, z: -60, w: 2600, l: 2600, h: 60, color: blue }));
  pieces.push(P({ kind: 'block', x: 0, y: 5800, z: 20, w: 2300, l: 70, h: 110, color: pink, move: { dx: 0, dy: 0, dz: 0, period: 0, phase: 0, axis: 'z', rpm: 9 } }));
  zones.push(Z({ kind: 'checkpoint', name: 'Spinner', order: 1, x: 0, y: 7050, z: 0, rot: N, w: 1100, h: 700 }));
  // 3. Launcher across the gap
  pieces.push(deck(0, 7800, 0, 1100, 1600, { color: white }));
  zones.push(Z({ kind: 'launch', name: 'Launcher', x: 0, y: 8350, z: 0, rot: N, w: 900, l: 300, h: 180, power: 2150, angle: 38 }));
  pieces.push(deck(0, 14300, 200, 2400, 4600, { color: violet }));
  zones.push(Z({ kind: 'checkpoint', name: 'Landing', order: 2, x: 0, y: 14900, z: 200, rot: N, w: 2200, h: 900 }), Z({ kind: 'boost', name: 'Boost B', x: 0, y: 15500, z: 200 }));
  // 4. Turn east: lift up to the high road
  pieces.push(deck(1900, 15900, 200, 1400, 1400, { color: violet }));
  pieces.push(P({ kind: 'block', x: 3250, y: 15900, z: 140, w: 1200, l: 1200, h: 60, color: gold, move: { dx: 0, dy: 0, dz: 700, period: 7, phase: 0, axis: 'z', rpm: 0 } }));
  pieces.push(deck(5400, 15900, 900, 3000, 1400, { color: white }));
  zones.push(Z({ kind: 'checkpoint', name: 'High road', order: 3, x: 5200, y: 15900, z: 900, rot: 0, w: 1300, h: 700 }));
  // 5. South again: ramp down into a half pipe, then the tube
  pieces.push(deck(7700, 15500, 900, 1600, 2200, { color: white }));
  pieces.push(P({ kind: 'ramp', x: 7700, y: 13200, z: 340, w: 1400, l: 2400, h: 560, color: blue }));
  pieces.push(P({ kind: 'halfpipe', x: 7700, y: 9400, z: 330, w: 2000, l: 5200, h: 700 }));
  pieces.push(P({ kind: 'wall', x: 7700, y: 9400, z: 330, w: 700, l: 80, h: 330, color: pink, move: { dx: 900, dy: 0, dz: 0, period: 5, phase: 0.25, axis: 'z', rpm: 0 } }));
  zones.push(Z({ kind: 'boost', name: 'Boost C', x: 7700, y: 11200, z: 330 }), Z({ kind: 'checkpoint', name: 'Half pipe', order: 4, x: 7700, y: 7200, z: 330, rot: -N, w: 1900, h: 900 }));
  pieces.push(P({ kind: 'tube', x: 7700, y: 4200, z: 320, w: 1100, l: 5200, h: 1100, color: violet }));
  // 6. Last platform: through the ring and over the line
  pieces.push(deck(7700, -900, 300, 1800, 5000, { color: white }));
  pieces.push(P({ kind: 'ring', x: 7700, y: -900, z: 145, w: 1300, l: 140, h: 1300, color: gold }));
  zones.push(Z({ kind: 'finish', name: 'Finish', x: 7700, y: -2300, z: 300, rot: -N, w: 1700, h: 800 }));
  // Scenery (no collision): towers in the clouds
  for (let i = 0; i < 26; i++) {
    const a = i * 2.399, r = 5500 + ((i * 733) % 5000), x = 3800 + Math.cos(a) * r, y = 6500 + Math.sin(a) * r;
    if ((Math.abs(x) < 2600 && y > -1500) || (Math.abs(x - 7700) < 2600) || y > 13000) continue;
    pieces.push(P({ kind: 'block', x, y, z: -5200, w: 600 + ((i * 97) % 500), l: 600 + ((i * 61) % 500), h: 3400 + ((i * 577) % 2300), rot: i * 17, ghost: false, color: ['#334155', '#3b4a6b', '#475569'][i % 3] }));
  }
  return { id: 'skyline', name: 'Skyline Run', blurb: 'Time trial above the city: spinner, launch gap, lift, half pipe, tube.', map: { base: 'open', sky: 'sunset', killZ: -900, ball: false }, pieces, zones, script: '' };
}

/** Freestyle Park: an open playground with a ball, quarter pipes, rings and a moving goal. */
function park(): BuiltInMap {
  const pieces: Piece[] = [deck(0, 0, 0, 9000, 9000, { color: '#a7f3d0' })], zones: Zone[] = [];
  for (const [x, y, rot] of [[0, 4050, 0], [0, -4050, 180], [4050, 0, -90], [-4050, 0, 90]]) pieces.push(P({ kind: 'curve', x, y, z: 0, w: 9000, l: 900, h: 1100, rot }));
  pieces.push(P({ kind: 'halfpipe', x: -2300, y: -600, z: 0, w: 1500, l: 2600, h: 600 }), P({ kind: 'sphere', x: 2300, y: 1500, z: 0, w: 1500, l: 1500, h: 350 }), P({ kind: 'kicker', x: 1800, y: -1800, z: 0, w: 1100, l: 700, h: 260 }));
  [[600, 700, 0], [1100, 1400, 40], [1500, 2100, 80]].forEach(([z, y, rot], i) => pieces.push(P({ kind: 'ring', x: -300 + i * 250, y, z, w: 700, l: 100, h: 700, rot })));
  pieces.push(P({ kind: 'ring', x: 1800, y: 200, z: 700, w: 900, l: 110, h: 900, move: { dx: 0, dy: 0, dz: 500, period: 8, phase: 0, axis: 'z', rpm: 5 } }));
  zones.push(Z({ kind: 'start', name: 'Start', x: 0, y: -2800, z: 0, rot: 90 }));
  for (const [x, y] of [[-3000, 3000], [3000, 3000], [3000, -3000], [-3000, -3000]]) zones.push(Z({ kind: 'boost', name: 'Boost', x, y, z: 0 }));
  zones.push(Z({ kind: 'launch', name: 'Sky launcher', x: 0, y: -1200, z: 0, rot: 90, power: 1900, angle: 65 }), Z({ kind: 'goal', name: 'Goal', x: 0, y: 3100, z: 0, rot: 90, w: 1500, l: 300, h: 640, team: 0 }));
  return { id: 'park', name: 'Freestyle Park', blurb: 'Quarter pipes on every side, rings to thread and a ball to chase.', map: { base: 'open', sky: 'day', killZ: -1500, ball: true }, pieces, zones, script: '' };
}

export const BUILT_IN_MAPS: BuiltInMap[] = [skyline(), park()];

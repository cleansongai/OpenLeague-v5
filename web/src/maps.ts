// Maps that come with the game. They're ordinary mods: load one, open the editor and take it apart.
import { BALL_PRESETS, DEFAULT_RULES, clampMap, clampPiece, clampZone, type GameModeId, type MapInfo, type Rules, type Piece, type Zone } from './pieces.ts';
import { run, type Draft } from './commands.ts';

export interface BuiltInMap { id: string; name: string; blurb: string; mode: GameModeId; map: MapInfo; pieces: Piece[]; zones: Zone[]; script: string; }
const P = (p: Partial<Piece>) => clampPiece(p), Z = (z: Partial<Zone>) => clampZone(z);
const M = (mode: GameModeId, m: Partial<MapInfo>, rules: Partial<Rules> = {}) => clampMap({ ...m, mode, rules: { ...DEFAULT_RULES, ...rules } });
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
  return { id: 'skyline', name: 'Skyline Run', blurb: 'Time trial above the city: spinner, launch gap, lift, half pipe, tube.', mode: 'trials', map: M('trials', { base: 'open', sky: 'sunset', killZ: -900, ball: false }), pieces, zones, script: '' };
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
  return { id: 'park', name: 'Freestyle Park', blurb: 'Quarter pipes on every side, rings to thread and a ball to chase.', mode: 'default', map: M('default', { base: 'open', sky: 'day', killZ: -1500, ball: true }), pieces, zones, script: '' };
}

/** The stadium as it comes: nothing added. */
const stadium = (): BuiltInMap => ({ id: 'stadium', name: 'Stadium', blurb: 'The clean arena: pitch, two goals and a ball.', mode: 'default', map: M('default', {}), pieces: [], zones: [], script: '' });

/** First Lap: a wide, gentle circuit to learn on, and a simple base for your own track. */
function firstLap(): BuiltInMap {
  const pieces: Piece[] = [], zones: Zone[] = [], road = '#e2e8f0', edge = '#f87171', hill = '#93c5fd';
  const rail = (x: number, y: number, w: number, l: number, z = 0) => pieces.push(P({ kind: 'block', x, y, z, w, l, h: 90, color: edge }));
  pieces.push(deck(0, 0, 0, 1400, 9000, { color: road }), deck(6000, 0, 0, 1400, 9000, { color: road }), deck(3000, 3800, 0, 4600, 1400, { color: road }), deck(3000, -3800, 0, 4600, 1400, { color: road }));
  rail(-740, 0, 80, 9000); rail(6740, 0, 80, 9000); rail(740, 0, 80, 6200); rail(5260, 0, 80, 6200); rail(3000, 4540, 7400, 80); rail(3000, -4540, 7400, 80); rail(3000, 3060, 4440, 80); rail(3000, -3060, 4440, 80);
  // a hill on the far straight, a chicane on the near one
  pieces.push(P({ kind: 'ramp', x: 6000, y: 1700, z: 0, w: 1400, l: 1600, h: 420, rot: 180, color: hill }), deck(6000, 200, 420, 1400, 1400, { color: hill }), P({ kind: 'ramp', x: 6000, y: -1300, z: 0, w: 1400, l: 1600, h: 420, color: hill }));
  pieces.push(P({ kind: 'wall', x: -360, y: 600, z: 0, w: 680, l: 80, h: 200, color: '#fbbf24' }), P({ kind: 'wall', x: 360, y: 1900, z: 0, w: 680, l: 80, h: 200, color: '#fbbf24' }));
  zones.push(Z({ kind: 'start', name: 'Start', x: 0, y: -2200, z: 0, rot: 90 }), Z({ kind: 'boost', name: 'Boost A', x: 0, y: -1200, z: 0 }), Z({ kind: 'boost', name: 'Boost B', x: 3000, y: 3800, z: 0 }), Z({ kind: 'boost', name: 'Boost C', x: 3000, y: -3800, z: 0 }));
  zones.push(Z({ kind: 'checkpoint', name: 'Top straight', order: 1, x: 2400, y: 3800, z: 0, rot: 0, w: 1400 }), Z({ kind: 'checkpoint', name: 'Hilltop', order: 2, x: 6000, y: 200, z: 420, rot: -90, w: 1400 }), Z({ kind: 'checkpoint', name: 'Bottom straight', order: 3, x: 3600, y: -3800, z: 0, rot: 180, w: 1400 }));
  zones.push(Z({ kind: 'finish', name: 'Finish', x: 0, y: -2900, z: 0, rot: 90, w: 1400 }));
  return { id: 'firstlap', name: 'First Lap', blurb: 'An easy circuit: three checkpoints, a chicane and a hill. A good base for your own track.', mode: 'trials', map: M('trials', { base: 'open', sky: 'day', killZ: -700, ball: false }), pieces, zones, script: '' };
}

/** Container Yard: rows of containers with nooks to hide in and a raised walkway. */
function yard(): BuiltInMap {
  const pieces: Piece[] = [deck(0, 0, 0, 8800, 8800, { color: '#94a3b8' })], zones: Zone[] = [], paint = ['#ef4444', '#3b82f6', '#f59e0b', '#10b981', '#e2e8f0', '#8b5cf6'];
  for (const s of [-1, 1]) pieces.push(P({ kind: 'block', x: s * 4350, y: 0, z: 0, w: 100, l: 8800, h: 700, color: '#475569' }), P({ kind: 'block', x: 0, y: s * 4350, z: 0, w: 8800, l: 100, h: 700, color: '#475569' }));
  let n = 0; const box = (x: number, y: number, rot: number, z = 0, l = 900) => pieces.push(P({ kind: 'block', x, y, z, w: 300, l, h: 320, rot, color: paint[(n++ * 5 + 2) % paint.length] }));
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
    if (!i && !j) continue; // the middle is where rounds start
    const x = i * 1600, y = j * 1600, k = (i * 7 + j * 3 + 40) % 4, t = (((i * 5 + j * 11 + 80) % 4) * Math.PI) / 2, c = Math.round(Math.cos(t)), s = Math.round(Math.sin(t)), at = (a: number, b: number): [number, number] => [x + a * c - b * s, y + a * s + b * c], d = (t * 180) / Math.PI;
    if (k === 0) { box(...at(-450, 0), d); box(...at(450, 0), d); box(...at(0, 600), d + 90, 0, 1200); zones.push(Z({ kind: 'hide', name: `Nook ${zones.length + 1}`, x: at(0, 200)[0], y: at(0, 200)[1], z: 0 })); } // a dead end
    else if (k === 1) { box(...at(-300, 0), d); box(...at(300, 450), d + 90); box(...at(-300, 0), d, 320); zones.push(Z({ kind: 'hide', name: `Corner ${zones.length + 1}`, x: at(60, 130)[0], y: at(60, 130)[1], z: 0 })); }
    else if (k === 2) { box(...at(-350, 0), d); box(...at(350, 0), d); box(...at(0, 0), d + 90, 320, 1000); zones.push(Z({ kind: 'hide', name: `Tunnel ${zones.length + 1}`, x, y, z: 0 })); } // under a bridge
    else { box(...at(0, -350), d + 90); box(...at(0, 350), d + 90); zones.push(Z({ kind: 'hide', name: `Alley ${zones.length + 1}`, x, y, z: 0 })); }
  }
  // an office you can drive up to
  pieces.push(P({ kind: 'block', x: -4050, y: 0, z: 0, w: 500, l: 1000, h: 300, color: '#64748b' }), P({ kind: 'ramp', x: -4050, y: -950, z: 0, w: 500, l: 900, h: 300, color: '#cbd5e1' }));
  for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; zones.push(Z({ kind: 'start', name: `Start ${i + 1}`, x: Math.cos(a) * 330, y: Math.sin(a) * 330, z: 0, rot: i * 60 })); }
  for (const [x, y] of [[-800, 800], [800, 800], [800, -800], [-800, -800], [2400, 2400], [-2400, -2400], [2400, -2400], [-2400, 2400]]) zones.push(Z({ kind: 'boost', name: 'Boost', x, y, z: 0, power: 35 }));
  return { id: 'yard', name: 'Container Yard', blurb: 'Dead ends, tunnels and corners between stacked containers. You seek.', mode: 'hide', map: M('hide', { base: 'open', sky: 'sunset', killZ: -900, ball: false }, { role: 'seek', hiders: 5, hideTime: 12, roundTime: 150 }), pieces, zones, script: '' };
}

/** Night City: streets and courtyards on the stadium floor. No marked spots, so bots choose their own. */
function city(): BuiltInMap {
  const pieces: Piece[] = [], zones: Zone[] = [], glass = ['#1e3a5f', '#334155', '#3b3f6b', '#27506b'];
  for (let i = -2; i <= 2; i++) for (let j = -3; j <= 3; j++) {
    if (!i && !j) continue;
    const x = i * 1400, y = j * 1250, k = (i * 3 + j * 5 + 60) % 5, h = 350 + ((i * 197 + j * 331 + 4000) % 500), color = glass[(i + j * 2 + 20) % 4], B = (dx: number, dy: number, w: number, l: number, hh = h) => pieces.push(P({ kind: 'block', x: x + dx, y: y + dy, z: 0, w, l, h: hh, color }));
    if (k < 2) B(0, 0, 850, 720); // solid block
    else if (k === 2) { B(-320, 0, 200, 720); B(320, 0, 200, 720); B(0, 285, 440, 150); } // courtyard
    else if (k === 3) { B(0, 270, 850, 180); B(0, -270, 850, 180); } // covered arcade
    else { B(-250, 0, 350, 720); B(270, -230, 310, 260); }
  }
  for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; zones.push(Z({ kind: 'start', name: `Start ${i + 1}`, x: Math.cos(a) * 300, y: Math.sin(a) * 300, z: 0, rot: i * 60 })); }
  return { id: 'city', name: 'Night City', blurb: 'City blocks inside the stadium, with streets and courtyards. You hide, a bot hunts you.', mode: 'hide', map: M('hide', { base: 'arena', sky: 'night', ball: false }, { role: 'hide', hiders: 4, hideTime: 15, roundTime: 120 }), pieces, zones, script: '' };
}

/** Coin Rush: coins on the ground, up ramps, across decks and in a half pipe. */
function coinRush(): BuiltInMap {
  const pieces: Piece[] = [deck(0, 0, 0, 7000, 7000, { color: '#a7f3d0' })], zones: Zone[] = [Z({ kind: 'start', name: 'Start', x: 0, y: -2900, z: 0, rot: 90 })];
  for (const [x, y, rot] of [[0, 3550, 0], [0, -3550, 0], [3550, 0, 90], [-3550, 0, 90]]) pieces.push(P({ kind: 'wall', x, y, z: 0, w: 7200, l: 100, h: 260, rot, color: '#34d399' }));
  pieces.push(P({ kind: 'ramp', x: 0, y: -900, z: 0, w: 900, l: 1400, h: 400, color: '#93c5fd' }), deck(0, 600, 400, 2600, 1600, { color: '#c4b5fd' }), P({ kind: 'ramp', x: 0, y: 2100, z: 0, w: 900, l: 1400, h: 400, rot: 180, color: '#93c5fd' }));
  pieces.push(P({ kind: 'halfpipe', x: -2400, y: 400, z: 0, w: 1300, l: 2800, h: 500 }), P({ kind: 'sphere', x: 2400, y: 700, z: 0, w: 1500, l: 1500, h: 260, color: '#f0abfc' }));
  pieces.push(P({ kind: 'block', x: 1900, y: -1500, z: 0, w: 1300, l: 80, h: 110, color: '#f9a8d4', move: { dx: 0, dy: 0, dz: 0, period: 0, phase: 0, axis: 'z', rpm: 8 } }));
  const coin = (x: number, y: number, z = 0) => zones.push(Z({ kind: 'coin', name: `Coin ${zones.length}`, x, y, z }));
  for (const y of [-2300, -1900]) coin(0, y); coin(0, -900, 200); coin(-900, 600, 400); coin(0, 600, 400); coin(900, 600, 400); coin(0, 2100, 200); coin(0, 3000);
  for (const y of [-600, 400, 1400]) coin(-2400, y, 40); coin(-2800, -2600); coin(-1600, -2300); coin(-2600, 2800); coin(-1300, 2800);
  coin(2400, 700, 260); coin(2600, 2700); coin(1400, 2900); coin(3000, -200); coin(1900, -2400); coin(2800, -2800);
  zones.push(Z({ kind: 'boost', name: 'Boost', x: 1200, y: -2900, z: 0, power: 50 }), Z({ kind: 'boost', name: 'Boost', x: -2400, y: 2400, z: 0, power: 50 }), Z({ kind: 'boost', name: 'Boost', x: 3100, y: 1700, z: 0, power: 50 }));
  return { id: 'coins', name: 'Coin Rush', blurb: 'Grab all 21 coins against the clock. Find your own fastest route.', mode: 'mini', map: M('mini', { base: 'open', sky: 'day', killZ: -700, ball: false }, { game: 'coins', roundTime: 90 }), pieces, zones, script: '' };
}

/** Dodgeball Drop: a floating disc with cannons all around. They aim at you and speed up. */
function dodgeball(): BuiltInMap {
  const pieces: Piece[] = [P({ kind: 'pillar', x: 0, y: 0, z: -80, w: 4400, l: 4400, h: 80, color: '#fda4af' })], zones: Zone[] = [Z({ kind: 'start', name: 'Start', x: 0, y: -900, z: 0, rot: 90 })];
  const looks = [{ radius: 120, mass: 60, color: '#ef4444' }, { radius: 170, mass: 90, color: '#f59e0b' }];
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 + 0.2, x = Math.cos(a) * 2900, y = Math.sin(a) * 2900;
    pieces.push(P({ kind: 'pillar', x, y, z: -1200, w: 420, l: 420, h: 1300, color: '#475569' }));
    zones.push(Z({ kind: 'ballspawn', name: `Cannon ${i + 1}`, x, y, z: 100, rot: (a * 180) / Math.PI + 180, w: 300, l: 300, h: 60, power: 1500, angle: 12, max: 4, ball: { ...looks[i % 2], bounce: 0.7, friction: 0.35, drag: 0.03, maxSpeed: 6000, hit: 1, gravity: 1 } }));
  }
  return { id: 'dodgeball', name: 'Dodgeball Drop', blurb: 'Eight cannons aim at you, faster and faster. One hit or one fall ends it.', mode: 'mini', map: M('mini', { base: 'open', sky: 'sunset', killZ: -500, ball: false }, { game: 'survive' }), pieces, zones, script: '' };
}

/** Goal Rush: three goals, five balls, one minute. */
function goalRush(): BuiltInMap {
  const pieces: Piece[] = [deck(0, 0, 0, 6000, 6000, { color: '#bbf7d0' })], zones: Zone[] = [Z({ kind: 'start', name: 'Start', x: 0, y: -2300, z: 0, rot: 90 })];
  for (const [x, y, rot] of [[0, 2700, 0], [0, -2700, 180], [2700, 0, -90], [-2700, 0, 90]]) pieces.push(P({ kind: 'curve', x, y, z: 0, w: 6000, l: 600, h: 900, rot, color: '#cbd5e1' }));
  for (const [x, y, rot] of [[0, 2450, 90], [2450, 400, 0], [-2450, 400, 180]]) zones.push(Z({ kind: 'goal', name: 'Goal', x, y, z: 0, rot, w: 1500, l: 400, h: 620, team: 0 }));
  const ball = (x: number, y: number, preset: number) => zones.push(Z({ kind: 'ball', name: 'Ball', x, y, z: 0, ball: { ...BALL_PRESETS[preset].props } }));
  ball(0, 0, 0); ball(-1100, 300, 0); ball(1100, 300, 0); ball(-700, -1100, 1); ball(700, -1100, 3);
  for (const [x, y] of [[-1900, -1900], [1900, -1900], [0, 1300]]) zones.push(Z({ kind: 'boost', name: 'Boost', x, y, z: 0 }));
  return { id: 'goalrush', name: 'Goal Rush', blurb: 'Three goals, five balls, one minute. Every goal counts.', mode: 'mini', map: M('mini', { base: 'open', sky: 'day', killZ: -700, ball: false }, { game: 'goals', roundTime: 60 }), pieces, zones, script: '' };
}

/** Templates made with the editor's own build tools: the same commands you can run yourself. */
function made(id: string, name: string, blurb: string, base: Partial<MapInfo>, steps: [string, Record<string, unknown>][]): BuiltInMap {
  const d: Draft = { name, physics: {}, map: clampMap({ base: 'open', ball: false, ...base }), pieces: [], zones: [] }; for (const [cmd, args] of steps) run(d, cmd, args);
  return { id, name, blurb, mode: d.map.mode, map: d.map, pieces: d.pieces, zones: d.zones, script: '' };
}
const ringFlight = () => made('ringflight', 'Ring Flight', 'Two levels of rings that shrink as you climb. Touch one and you go back.', { sky: 'sunset' }, [
  ['ring_run', { x: -4000, y: -9000, facing: 90, count: 8, from: 1300, to: 900, gap: 1400, turn: 20, climb: 10, seed: 3 }], ['ring_run', { count: 10, from: 900, to: 600, gap: 1250, turn: 35, climb: 8, seed: 5 }]]);
const tumble = () => made('tumble', 'Tumble Track', 'A party-game obstacle run: spinners, sliding doors and walls that pop up.', { sky: 'day' }, [
  ['road', { width: 1300, bank: 10, rails: true, points: [[0, -7000, 0], [0, -3500, 0], [1500, -500, 300], [4500, 500, 300], [6500, 3000, 700], [5000, 6000, 700], [1500, 6500, 300], [-1500, 5000, 300], [-3500, 2500, 900], [-3500, -1500, 900]] }], ['gates', { count: 5, boosts: 6 }], ['obstacles', { count: 9, seed: 4 }]]);
const hoops = () => made('hoops', 'Hoops', 'A basketball court for cars. Every basket is worth two.', { sky: 'day' }, [['pitch', { sport: 'basketball', w: 5200, l: 7600 }], ['set_map', { map: { rules: { roundTime: 120 } } }]]);
const sumoRock = () => made('sumorock', 'Sumo Rock', 'Six cars, one platform, lava below. Last one standing wins.', { sky: 'night' }, [['sumo', { size: 4400, tiers: 1, rivals: 5, lava: true }]]);
const thornRing = () => made('thornring', 'Knockout: Thorn Ring', 'Six cars on a disc with spikes around the edge. Dodge into them, three lives each.', { sky: 'night' }, [['knockout', { shape: 'disc', size: 5200, rivals: 5 }]]);
const crossing = () => made('crossing', 'Knockout: The Crossing', 'Narrow arms, a pillar in the middle and nowhere to hide.', { sky: 'sunset' }, [['knockout', { shape: 'cross', size: 6400, rivals: 5 }]]);
const highGround = () => made('highground', 'Knockout: King of the Hill', 'A hill in the middle, spikes around it. Everyone wants the top.', { sky: 'day' }, [['knockout', { shape: 'steps', size: 5800, rivals: 5 }]]);
const bulletRing = () => made('bulletring', 'Bullet Ball: The Ring', 'Last car standing. Dodge into the ball to send it at someone else, backflip to freeze it, or grab a car to pass it on.', { sky: 'night' }, [['bullet', { shape: 'round', size: 5600, rivals: 7 }]]);
const bulletHall = () => made('bullethall', 'Bullet Ball: Pillar Hall', 'The same, with five pillars to dodge behind.', { sky: 'sunset' }, [['bullet', { shape: 'pillars', size: 6200, rivals: 7 }]]);
const bigHouse = () => made('house', 'The Big House', 'Twenty rooms full of furniture to hide behind. You seek.', { sky: 'day' }, [['building', { cols: 5, rows: 4, room: 1150, seed: 7 }], ['set_map', { map: { rules: { role: 'seek', hiders: 5, hideTime: 15, roundTime: 180 } } }]]);
const seeker = (): BuiltInMap => ({ id: 'seeker', name: 'Seeker: Goals', blurb: 'The ball hunts for the goal by itself after every touch, faster each time. Best as a match against bots.', mode: 'default', map: M('default', { twists: { seeker: 1 } }), pieces: [], zones: [], script: '' });
const hunter = (): BuiltInMap => ({ id: 'hunter', name: 'Seeker: Players', blurb: 'The ball hunts someone on the other team. Smash it back at them, or it catches you and sends you flying. Best as a match against bots.', mode: 'default', map: M('default', { twists: { hunter: 1 } }), pieces: [], zones: [], script: '' });
const powerUps = (): BuiltInMap => ({ id: 'powerups', name: 'Power-Up Party', blurb: 'Everyone gets random powers: long punch, freeze, magnet, grapple, twister and more. Best as a match against bots.', mode: 'default', map: M('default', { twists: { powers: 8 } }), pieces: [], zones: [], script: '' });
const speedball = (): BuiltInMap => ({ id: 'speedball', name: 'Speedball', blurb: 'The stadium, but the ball gets faster every hit. Try it as a match against bots.', mode: 'default', map: M('default', { twists: { faster: 8 } }), pieces: [], zones: [], script: '' });

/** Templates, grouped by the mode they're for. */
export const BUILT_IN_MAPS: BuiltInMap[] = [stadium(), park(), seeker(), hunter(), powerUps(), speedball(), skyline(), firstLap(), ringFlight(), tumble(), yard(), city(), bigHouse(), thornRing(), crossing(), highGround(), bulletRing(), bulletHall(), coinRush(), dodgeball(), goalRush(), hoops(), sumoRock()];

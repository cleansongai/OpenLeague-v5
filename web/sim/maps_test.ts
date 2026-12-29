// Map tests in the real sim: geometry maths, zones, .olmod round trip, and an autopilot that has to finish
// Skyline Run (so the built-in course is known to be completable).
import { readFile } from 'node:fs/promises';
import { OpenLeagueSim, Mode, type Arena, type CarState } from './openleague-sim.ts';
import { pieceTriangles, orientedTriangles, isMoving, motionOf, motionPose, rotation, anglesOf, ballSlots, ballHome, clampPiece, clampZone, PIECE_KINDS, DEFAULT_MAP, type Zone } from '../src/pieces.ts';
import { Course, fmtTime, type CourseApi } from '../src/course.ts';
import { BUILT_IN_MAPS, type BuiltInMap } from '../src/maps.ts';
import { exportMod, importMod } from '../src/mod.ts';
import { align, rest, squareUp } from '../src/snap.ts';

let fails = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const sim = await OpenLeagueSim.load(await readFile(process.argv[2] ?? 'build/wasm/openleague_sim.wasm'));

// ---- maths ----
let worst = 0;
for (let i = 0; i < 500; i++) {
  const p = { rot: (i * 37) % 360, pitch: ((i * 53) % 170) - 85, roll: (i * 91) % 360 }, m = rotation(p), n = rotation(anglesOf(m));
  worst = Math.max(worst, ...m.map((v, k) => Math.abs(v - n[k])));
}
check(worst < 1e-6, `rotation <-> angles round trip (error ${worst.toExponential(1)})`);
for (const k of PIECE_KINDS) {
  const t = pieceTriangles(clampPiece({ kind: k.kind, x: 0, y: 0, z: 0, w: k.w, l: k.l, h: k.h }));
  if (!t.length || t.some((v) => !Number.isFinite(v))) check(false, `${k.name} geometry`);
}
check(true, `${PIECE_KINDS.length} shapes generate`);

// ---- build a map the way the game does ----
function build(m: BuiltInMap): Arena {
  const a = sim.createArena({ mode: m.map.base === 'open' ? Mode.Void : Mode.Soccar });
  a.edit(() => {
    const still = m.pieces.filter((p) => !p.ghost && !isMoving(p)).map((p) => pieceTriangles(p)), all = new Float32Array(still.reduce((n, t) => n + t.length, 0));
    let o = 0; for (const t of still) { all.set(t, o); o += t.length; } if (all.length) a.addStaticMesh(all);
    for (const p of m.pieces.filter((q) => !q.ghost && isMoving(q))) a.addMover(orientedTriangles(p), motionOf(p));
  });
  return a;
}
const apiFor = (a: Arena, log: string[]): CourseApi => ({ setCar: (c) => a.setCar(c), setBall: (pos, vel) => a.setBall({ ...a.getState().ball, pos: pos as never, vel: vel as never }), setExtra: (i, pos, vel) => a.setExtraBall(i, !!pos, pos ? { pos: pos as never, vel: vel as never, angVel: [0, 0, 0], rot: [1, 0, 0, 0, 1, 0, 0, 0, 1] } : undefined), message: (t) => log.push(t), goal: (t) => log.push(`goal ${t}`), enter: (z) => log.push(`enter ${z}`) });

// ---- a shape's surface is where the maths says, in every orientation ----
{
  const a = sim.createArena({ mode: Mode.Void });
  a.addStaticMesh(pieceTriangles(clampPiece({ kind: 'ramp', x: 0, y: 0, z: 0, w: 4000, l: 4000, h: 1000, rot: 90 })));
  const id = a.addCar(0, 0), s = a.getState().cars[0]; // rot 90: rises towards -x
  a.setCar({ ...s, body: { ...s.body, pos: [-1000, 0, 800], vel: [0, 0, 0], angVel: [0, 0, 0], rot: [1, 0, 0, 0, 1, 0, 0, 0, 1] } }); a.step(60);
  const z = a.getState().cars[0].body.pos, want = 1000 * (0.5 - z[0] / 4000);
  check(Math.abs(z[2] - want - 17) < 6, `car sits on a turned ramp (z ${z[2].toFixed(0)}, slope ${want.toFixed(0)}, car ${id})`); a.destroy();
}
// ---- zones ----
{
  const zs: Zone[] = [clampZone({ kind: 'teleport', name: 'in', x: 0, y: 1000, z: 0, rot: 90, target: 'out' }), clampZone({ kind: 'trigger', name: 'out', x: 3000, y: 0, z: 0, rot: 0 }), clampZone({ kind: 'launch', name: 'up', x: -3000, y: 0, z: 0, rot: 0, power: 2000, angle: 90 })];
  const a = sim.createArena(), id = a.addCar(0, 0), log: string[] = [], api = apiFor(a, log), c = new Course(zs, { ...DEFAULT_MAP }, id), car = a.getState().cars[0];
  a.setCar({ ...Course.carAt(car, zs[0]), body: { ...Course.carAt(car, zs[0]).body, vel: [0, 1200, 0] } }); c.tick(a.getState(), api);
  let b = a.getState().cars[0].body;
  check(Math.abs(b.pos[0] - 3000) < 1 && Math.abs(b.vel[0] - 1200) < 2 && Math.abs(b.vel[1]) < 2, `teleport keeps speed and turns it to the exit's direction (${b.vel.map((v) => v.toFixed(0))})`);
  a.setCar(Course.carAt(car, zs[2])); c.tick(a.getState(), api); b = a.getState().cars[0].body;
  check(Math.abs(b.vel[2] - 2000) < 2, `launcher throws straight up (${b.vel[2].toFixed(0)} uu/s)`); a.destroy();
}

// ---- drag-to-place snapping ----
{
  const deck = clampPiece({ kind: 'block', x: 1000, y: 0, z: 0, w: 800, l: 1200, h: 100 }), b = clampPiece({ kind: 'block', w: 400, l: 600, h: 200 }), eq = (a: number[], e: number[]) => a.every((v, k) => Math.abs(v - e[k]) < 0.02);
  check(eq(rest(b, { point: [0, 0, 100], normal: [0, 0, 1] }), [0, 0, 100]), 'rests on a floor');
  check(eq(rest(b, { point: [600, 0, 500], normal: [-1, 0, 0] }), [400, 0, 400]), 'presses flat against a wall, held by its middle');
  check(eq(rest({ ...b, rot: 90 }, { point: [600, 0, 500], normal: [-1, 0, 0] }), [300, 0, 400]), 'a turned piece uses its turned size');
  check(eq(rest(b, { point: [0, 0, 2000], normal: [0, 0, -1] }), [0, 0, 1800]), 'hangs from a ceiling');
  const ball = clampZone({ kind: 'ball', ball: { radius: 100 } as never }); check(eq(rest(ball, { point: [0, 0, 0], normal: [0, 0, 1] }), [0, 0, 0]) && eq(rest(ball, { point: [500, 0, 300], normal: [-1, 0, 0] }), [400, 0, 200]), 'a ball touches with its surface');
  let r = align(b, [375, 480, 0], [deck], [0, 0, 1], 60); check(Math.abs(r.pos[0] - 400) < 0.02, `edges meet the neighbour (x ${r.pos[0]})`);
  r = align(b, [380, 30, 0], [deck], [0, 0, 1], 60); check(eq(r.pos, [400, 0, 0]) && r.with[0] === deck, `side touching and centres in line (${r.pos})`);
  r = align(b, [780, 280, 100], [deck], [0, 0, 1], 60); check(eq(r.pos, [800, 300, 100]), `corner flush with the deck it stands on (${r.pos})`);
  r = align(b, [-2013, 1988, 0], [deck], [0, 0, 1], 60); check(eq(r.pos, [-2000, 2000, 0]) && !r.with.length, `nothing near: 50 uu grid (${r.pos})`);
  const d30 = clampPiece({ ...deck, rot: 30 }), b30 = { ...b, rot: squareUp(100, 30) }, c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6); // beside a deck turned 30 degrees; b is turned a further 90
  r = align(b30, [1000 + c * 715, s * 715, 0], [d30], [0, 0, 1], 60); check(b30.rot === 120 && eq(r.pos, [1000 + c * 700, s * 700, 0]), `lines up beside a turned deck (${r.pos})`);
  r = align({ ...b, rot: 17 }, [380, 30, 0], [deck], [0, 0, 1], 60); check(!r.with.length, 'pieces at odd angles are left to the grid');
}

// ---- balls: a placed ball, a spawner fired by another zone, one on a timer, falling off, scoring ----
{
  const zs: Zone[] = [clampZone({ kind: 'ball', name: 'B', x: 1500, y: 1000, z: 0, ball: { bounce: 0.9, radius: 60 } as never }), clampZone({ kind: 'trigger', name: 'door', x: -2000, y: 0, z: 0 }),
    clampZone({ kind: 'ballspawn', name: 'cannon', x: 0, y: 3000, z: 0, rot: 90, target: 'door', max: 2, power: 2500, angle: 10 }), clampZone({ kind: 'ballspawn', name: 'drip', x: 3000, y: -2000, z: 0, every: 2, max: 3, target: 'nothing' }),
    clampZone({ kind: 'goal', name: 'net', x: 0, y: 4400, z: 0, rot: 90, w: 1800, l: 300, h: 900, team: 1 })];
  const slots = ballSlots(zs), a = sim.createArena(), log: string[] = [];
  a.edit(() => { for (const s of slots) { const b = zs[s.zone].ball!; a.addBall({ radius: b.radius, mass: b.mass, maxSpeed: b.maxSpeed, drag: b.drag, restitution: b.bounce, friction: b.friction, hitForceScale: b.hit, gravityScale: b.gravity }, false, { pos: ballHome(zs[s.zone]), vel: [0, 0, 0], angVel: [0, 0, 0], rot: [1, 0, 0, 0, 1, 0, 0, 0, 1] }); } });
  a.enableBall(false);
  const id = a.addCar(0, 0), c = new Course(zs, { ...DEFAULT_MAP, ball: false }, id), api = apiFor(a, log), run = (n: number) => { for (let i = 0; i < n; i++) { a.step(1); c.tick(a.getState(), api); } };
  const act = () => a.getState().balls.map((b) => (b.active ? 1 : 0)).join('');
  c.restart(a.getState(), api); check(slots.length === 6 && act() === '100000', `placed ball in play, spawners empty (${act()})`);
  const car = a.getState().cars[0]; a.setCar(Course.carAt(car, clampZone({ kind: 'start', name: '', x: -3500, y: -3000, z: 0 }))); run(2);
  check(act() === '100100', `timer spawner starts right away (${act()})`);
  a.setCar(Course.carAt(car, zs[1])); run(1); check(act() === '110100', `driving into "door" fires the cannon (${act()})`);
  run(200); check(log.includes('goal 1'), 'the cannon ball flies into the placed goal and scores'); run(500); check(act().slice(3) === '111', `timer keeps going up to its limit (${act()})`);
  a.setExtraBall(0, true, { ...a.getState().balls[0].body, pos: [0, 0, -4000] }); run(1); const p = a.getState().balls[0].body.pos; check(Math.abs(p[0] - 1500) < 2 && p[2] > 50, `a placed ball that falls off comes home (${p.map((v) => v.toFixed(0))})`);
  check(c.spawn('cannon', api) && !c.spawn('nope', api), 'scripts can fire a spawner by name'); a.destroy();
}

// ---- autopilot on Skyline Run ----
{
  const m = BUILT_IN_MAPS.find((x) => x.id === 'skyline')!, a = build(m), id = a.addCar(0, 0), log: string[] = [];
  const c = new Course(m.zones, m.map, id), api = apiFor(a, log);
  // waypoints: where a sensible player would aim, with a target speed; `wait` holds for the lift
  const W: { x: number; y: number; v: number; lift?: 'board' | 'leave' }[] = [
    { x: 420, y: 1500, v: 1100 }, { x: 420, y: 2150, v: 1000 }, { x: -420, y: 2700, v: 1000 }, { x: -420, y: 3300, v: 1200 }, { x: 0, y: 4400, v: 1300 }, { x: 0, y: 7050, v: 1500 }, { x: 0, y: 8300, v: 1400 },
    { x: 0, y: 14900, v: 1000 }, { x: 0, y: 15900, v: 600 }, { x: 2100, y: 15900, v: 600 }, { x: 3250, y: 15900, v: 350, lift: 'board' }, { x: 3250, y: 15900, v: 0, lift: 'leave' }, { x: 5200, y: 15900, v: 1000 },
    { x: 7300, y: 15900, v: 700 }, { x: 7700, y: 14800, v: 700 }, { x: 7700, y: 12000, v: 1100 }, { x: 7700, y: 10300, v: 1000 }, { x: 7700, y: 7200, v: 1300 }, { x: 7700, y: 4200, v: 1400 }, { x: 7700, y: 1000, v: 1400 }, { x: 7700, y: -2400, v: 1400 }];
  const lift = m.pieces.find((p) => p.move && p.move.dz === 700)!, lm = motionOf(lift);
  c.restart(a.getState(), api);
  let wi = 0, resets = 0, t = 0, boarding = false;
  const wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));
  for (; t < 120 * 150 && !c.done; t++) {
    const s = a.getState(), car: CarState = s.cars[0], [x, y, z] = car.body.pos, w = W[Math.min(wi, W.length - 1)];
    const liftZ = motionPose(lm, Number(s.tick)).offset[2], rising = motionPose(lm, Number(s.tick) + 1).offset[2] > liftZ;
    const d = Math.hypot(w.x - x, w.y - y), f = car.body.rot, sp = car.body.vel[0] * f[0] + car.body.vel[1] * f[1];
    let want = w.v;
    if (w.lift !== 'board') boarding = false;
    else { // stop short of the edge, then go once the lift is nearly down
      if (x > 1950 && x < 2500 && liftZ < 160 && !rising) boarding = true;
      want = boarding ? (d < 350 ? 150 : 900) : x > 2050 ? 0 : 400;
    }
    if (w.lift === 'leave') want = liftZ > 640 ? 900 : 0;
    const aim = w.lift === 'leave' ? { x: 5200, y: 15900 } : w, err = wrap(Math.atan2(aim.y - y, aim.x - x) - Math.atan2(f[1], f[0]));
    const throttle = want === 0 && Math.abs(sp) < 40 ? 0 : Math.abs(want - sp) < 20 ? 0.02 : Math.max(-1, Math.min(1, (want - sp) / 200)), air = !car.onGround;
    const up = f[8], pitchErr = -f[2], rollErr = f[5]; // level out in the air
    a.setInput(id, { throttle, steer: Math.max(-1, Math.min(1, err * 2.5)), boost: !air && want - sp > 500 && Math.abs(err) < 0.3, handbrake: false,
      pitch: air ? Math.max(-1, Math.min(1, pitchErr * 3 + 0.35 * dot(car.body.angVel, f, 3))) : 0, roll: air ? Math.max(-1, Math.min(1, rollErr * 3 + 0.35 * dot(car.body.angVel, f, 0))) : 0, yaw: air ? Math.max(-1, Math.min(1, err)) * 0.4 : 0 });
    a.step(1);
    const passed = c.passed; c.tick(a.getState(), api);
    const after = a.getState().cars[0].body.pos;
    if (Math.hypot(after[0] - x, after[1] - y, after[2] - z) > 600) { resets++; wi = [0, 6, 8, 13, 18][c.passed]; if (process.env.TRACE) console.log('RESET from', x.toFixed(0), y.toFixed(0), z.toFixed(0)); continue; }
    if (w.lift === 'leave' ? x > 4100 : d < (w.lift ? 120 : 260) || (passed !== c.passed)) wi++;
    if (process.env.TRACE && t % 120 === 0) console.log(t / 120, x.toFixed(0), y.toFixed(0), z.toFixed(0), 'v', sp.toFixed(0), 'wp', wi, 'up', up.toFixed(2), 'cp', c.passed, 'liftz', liftZ.toFixed(0));
    if (resets > 25) break;
  }
  function dot(v: number[], r: number[], k: number) { return v[0] * r[k] + v[1] * r[k + 1] + v[2] * r[k + 2]; }
  console.log('     ' + log.filter((l) => !l.startsWith('enter')).join(' | '));
  check(c.done, `autopilot finishes Skyline Run (${fmtTime(c.clock ?? 0)}, ${resets} falls, ${c.passed}/${c.checkpoints.length} checkpoints)`);
  // the same map survives being packed and shared
  const back = await importMod(await exportMod({ name: m.name, physics: {}, map: m.map, pieces: m.pieces, zones: m.zones, assets: [], car: { enabled: false } as never, script: '', scriptOn: false }));
  check(JSON.stringify([back.pieces, back.zones, back.map]) === JSON.stringify([m.pieces, m.zones, m.map]), 'map is identical after .olmod export and import'); a.destroy();
}
for (const m of BUILT_IN_MAPS) { const t0 = performance.now(), a = build(m); a.addCar(0, 0); const t1 = performance.now(); for (let i = 0; i < 1200; i++) a.step(1); console.log(`     ${m.name}: builds in ${(t1 - t0).toFixed(0)} ms, ${((performance.now() - t1) / 1200).toFixed(3)} ms per tick`); a.destroy(); }
{ // a big imported mesh
  const n = 270, tris: number[] = [], h = (i: number, j: number) => 200 * Math.sin(i * 0.2) * Math.cos(j * 0.17);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const q = (u: number, v: number) => [(u - n / 2) * 60, (v - n / 2) * 60, h(u, v)]; tris.push(...q(i, j), ...q(i + 1, j), ...q(i + 1, j + 1), ...q(i, j), ...q(i + 1, j + 1), ...q(i, j + 1)); }
  const t0 = performance.now(), a = sim.createArena({ mode: Mode.Void }); a.addStaticMesh(new Float32Array(tris)); const id = a.addCar(0, 0), t1 = performance.now();
  a.setCar({ ...a.getState().cars[0], boost: 100, body: { ...a.getState().cars[0].body, pos: [0, 0, 300], vel: [0, 0, 0] } }); for (let i = 0; i < 1200; i++) { a.setInput(id, { throttle: 1 }); a.step(1); }
  const z = a.getState().cars[0].body.pos; console.log(`     ${(tris.length / 9).toLocaleString('en')} triangles: loads in ${(t1 - t0).toFixed(0)} ms, ${((performance.now() - t1) / 1200).toFixed(3)} ms per tick`);
  check(z[2] > -250, `car drives on a ${(tris.length / 9 / 1000).toFixed(0)}k-triangle terrain without falling through (z ${z[2].toFixed(0)})`); a.destroy();
}
console.log(fails ? `RESULT: FAIL (${fails})` : 'RESULT: PASS'); process.exit(fails ? 1 : 0);

// The build tools: every command makes something valid, and what it makes can really be played in the sim.
import { readFile } from 'node:fs/promises';
import { OpenLeagueSim, Mode, type CarState, type Input } from './openleague-sim.ts';
import { pieceTriangles, orientedTriangles, isMoving, motionOf, ballSlots, ballHome, clampMap, clampPiece, roadFrames, DEFAULT_MAP, TWISTS } from '../src/pieces.ts';
import { COMMANDS, describe, navOf, problems, run, type Draft } from '../src/commands.ts';
import { Course, type CourseApi } from '../src/course.ts';
import { Driver, HideSeek, MiniGame, Sumo, SUMO_BUMP, type Round, type RoundApi } from '../src/rounds.ts';
import { Touch } from '../src/touch.ts';
import { Twists, type TwistApi } from '../src/twists.ts';
import { Homing, Hunter, Keeper } from '../src/homing.ts';
import { Powers, POWERS, type PowerApi } from '../src/powers.ts';
import { Bot, predictBall } from '../src/bots.ts';
import { BUILT_IN_MAPS } from '../src/maps.ts';
import { exportMod, importMod } from '../src/mod.ts';
import { DEFAULT_CREATIVE } from '../src/settings.ts';

let fails = 0; const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const sim = await OpenLeagueSim.load(await readFile(process.argv[2] ?? 'build/wasm/openleague_sim.wasm')), box = sim.hitbox(0);
const fresh = (): Draft => ({ name: 'T', physics: {}, map: clampMap({ base: 'open', ball: false }), pieces: [], zones: [] });
const still0 = (p: number[]) => ({ pos: [p[0], p[1], p[2]] as never, vel: [0, 0, 0] as never, angVel: [0, 0, 0] as never, rot: [1, 0, 0, 0, 1, 0, 0, 0, 1] as never });
function world(d: Pick<Draft, 'map' | 'pieces' | 'zones'>, cars = 1) {
  const a = sim.createArena({ mode: d.map.base === 'open' ? Mode.Void : Mode.Soccar, ...(d.map.freeBoost ? { boostUsedPerSecond: 0 } : {}), ...(d.map.rules.game === 'sumo' ? { bumpForceScale: SUMO_BUMP } : {}) }), s = d.pieces.filter((p) => !p.ghost && !isMoving(p)).map((p) => pieceTriangles(p)), all = new Float32Array(s.reduce((n, t) => n + t.length, 0)); let o = 0; for (const t of s) { all.set(t, o); o += t.length; }
  a.edit(() => { if (all.length) a.addStaticMesh(all); for (const p of d.pieces.filter((q) => !q.ghost && isMoving(q))) a.addMover(orientedTriangles(p), motionOf(p)); for (const q of ballSlots(d.zones)) { const b = d.zones[q.zone].ball!; a.addBall({ radius: b.radius, mass: b.mass, maxSpeed: b.maxSpeed, drag: b.drag, restitution: b.bounce, friction: b.friction, hitForceScale: b.hit, gravityScale: b.gravity }, false, still0(ballHome(d.zones[q.zone]))); } });
  a.enableBall(d.map.ball); const ids = Array.from({ length: cars }, () => a.addCar(0, 0)); a.resetKickoff(1);
  const c = new Course(d.zones, d.map, ids[0]), touch = new Touch(d.pieces), log: string[] = [], res = { title: '', detail: '', score: null as number | null }; let round: Round | null = null;
  const touching = (q: CarState) => touch.any && touch.hit(q, box, Number(a.getState().tick)); if (touch.any) c.touching = touching;
  const capi: CourseApi = { setCar: (x) => a.setCar(x), setBall: () => {}, setExtra: (i, p, v) => a.setExtraBall(i, !!p, p ? { ...still0(p), vel: v as never } : undefined), message: (t) => log.push(t), goal: (_t, k, w) => { if (round?.goal(w) && k !== undefined && k >= 0) c.sendHome(k, capi); else log.push('goal'); }, enter: () => {} };
  const api: RoundApi = { setCar: (x) => a.setCar(x), removeCar: (i) => a.removeCar(i), message: (t) => log.push(t), throwBall: () => {}, touching, end: (title, detail, score) => Object.assign(res, { title, detail, score }) };
  c.restart(a.getState(), capi);
  return { a, ids, c, log, res, api, capi, play(r: Round | null, ticks: number, me: (q: CarState, t: number) => Input, until?: () => boolean) { round = r; let t = 0; for (; t < ticks && !r?.over && !until?.(); t++) { const cur = a.getState(), inp = r?.bots(cur) ?? new Map<number, Input>(), m = cur.cars.find((q) => q.id === ids[0]); if (m) inp.set(m.id, r?.frozen(m.id) ? {} : me(m, t)); for (const [i, v] of inp) if (cur.cars.some((q) => q.id === i)) a.setInput(i, v); a.step(1); r?.tick(a.getState(), api); c.tick(a.getState(), capi); } return t / 120; } };
}
const clamp = (v: number) => Math.max(-1, Math.min(1, v));
/** Fly towards a point: turn the nose there and boost. */
function fly(m: CarState, to: number[]): Input {
  const R = m.body.rot, w = m.body.angVel, e = [0, 1, 2].map((k) => to[k] - m.body.pos[k]), el = Math.hypot(...e) || 1, sp = Math.min(1100, 500 + el * 0.8), g = [0, 1, 2].map((k) => ((e[k] / el) * sp - m.body.vel[k]) * 2 + (k === 2 ? 650 : 0)), l = Math.hypot(...g) || 1, dot = (i: number) => (g[0] * R[i] + g[1] * R[i + 1] + g[2] * R[i + 2]) / l, wl = (i: number) => w[0] * R[i] + w[1] * R[i + 1] + w[2] * R[i + 2];
  const f = dot(0), yaw = Math.atan2(dot(3), f), pitch = Math.atan2(dot(6), Math.hypot(f, dot(3)));
  return { throttle: 1, yaw: clamp(yaw * 4 - wl(6) * 0.9), pitch: clamp(pitch * 4 + wl(3) * 0.9), roll: clamp(R[5] * -2.2 + wl(0) * -0.3), boost: f > 0.8 && l > 350 };
}
// ---- every command runs with its defaults ----
for (const c of COMMANDS) {
  const d = fresh(); if (c.id === 'take_apart') d.map = { ...d.map, base: 'arena' }; if (['gates', 'obstacles'].includes(c.id)) run(d, 'road', { points: [[0, 0, 0], [3000, 2000, 300], [6000, 0, 0]] }); if (['hiding_spots', 'scatter', 'edit'].includes(c.id)) run(d, 'pitch');
  try { run(d, c.id, c.id === 'road' ? { points: [[0, 0, 0], [3000, 2000, 300]] } : c.id === 'edit' ? { index: 0, set: { x: 5 } } : {}); const same = JSON.stringify(d.pieces.map((p) => clampPiece(p))) === JSON.stringify(d.pieces) && JSON.stringify(clampMap(d.map)) === JSON.stringify(d.map); if (!same) check(false, `${c.id} makes something that changes when saved`); } catch (e) { check(false, `${c.id}: ${(e as Error).message}`); }
}
check(true, `${COMMANDS.length} commands run`);
{ const d = fresh(), was = JSON.stringify(d); let msg = ''; try { run(d, 'ring_run', { count: 60, gap: 6000, turn: 0 }); } catch (e) { msg = (e as Error).message; } check(/leave the map/.test(msg) && JSON.stringify(d) === was, 'a command that fails changes nothing'); try { run(d, 'pitch', { nonsense: 1 }); msg = ''; } catch (e) { msg = (e as Error).message; } check(/nonsense/.test(msg), `bad settings are refused: ${msg}`); }
// ---- road ----
{
  const d = fresh(); run(d, 'road', { width: 1200, bank: 30, rails: true, closed: true, points: [[0, -4000, 0], [4000, -4000, 0], [5000, 0, 500], [4000, 4000, 0], [0, 4000, 0], [-1500, 0, 0]] }); run(d, 'gates', { count: 6, boosts: 3 });
  const f = roadFrames(d.pieces[0]), lean = Math.max(...f.map((q) => Math.abs(q.side[2]))); check(lean > 0.2 && lean < 0.52, `the road leans into corners (${(Math.asin(lean) * 57.3).toFixed(0)}° of 30°)`);
  const w = world(d), nav = navOf(d), drv = new Driver(w.ids[0], nav), gates = [...w.c.checkpoints, d.zones.find((z) => z.kind === 'finish')!]; let k = -1, falls = 0, z0 = 0;
  const s = w.play(null, 120 * 90, (m) => { if (m.body.pos[2] < -300 && z0 >= -300) falls++; z0 = m.body.pos[2]; if (k !== w.c.passed || drv.arrived) { k = w.c.passed; const g = gates[Math.min(k, gates.length - 1)]; drv.go(m, nav.nearest(g.x, g.y, g.z)); } return drv.input(m, 1500, null, null); }, () => w.c.done);
  check(w.c.done, `a drawn loop with gates can be raced (${s.toFixed(1)} s, ${w.c.passed}/6, ${falls} falls)`); w.a.destroy();
}
// ---- ring run: flown by an autopilot ----
{
  const m = structuredClone(BUILT_IN_MAPS.find((q) => q.id === 'ringflight')!), w = world(m), gates = [...w.c.checkpoints, m.zones.find((z) => z.kind === 'finish')!]; let back = 0, was = 0;
  const s = w.play(null, 120 * 180, (q, t) => { if (process.env.DBG && t % 120 === 0) console.log(t / 120, w.c.passed, q.body.pos.map(Math.round), q.body.vel.map(Math.round), q.onGround); const g = gates[Math.min(w.c.passed, gates.length - 1)], pos = q.body.pos; if (Math.hypot(pos[0] - was, 0) > 0 && false) back++; if (q.onGround || false) return { throttle: 1, jump: pos[1] > -9300 }; return fly(q, [g.x, g.y, g.z + g.h / 2]); }, () => w.c.done);
  check(w.c.done, `Ring Flight can be flown to the end (${s.toFixed(0)} s, ${w.c.passed}/${w.c.checkpoints.length} rings)`); w.a.destroy(); void back; void was;
  const d = fresh(); run(d, 'ring_run', {}); run(d, 'ring_run', {}); check(d.zones.filter((z) => z.kind === 'finish').length === 1 && new Set(d.zones.filter((z) => z.kind === 'checkpoint').map((z) => z.order)).size === 19, 'a second level carries on: one finish, 19 numbered checkpoints');
}
// ---- lava ----
{
  const d = fresh(); run(d, 'ring', { x: 0, y: 0, z: 1000, facing: 90, size: 900 }); d.zones.unshift({ ...d.zones[0], kind: 'start', name: 'Start', y: -3000, fly: undefined }); const t = new Touch(d.pieces), car = (x: number, y: number, z: number) => ({ id: 1, body: { ...still0([x, y, z]), rot: [0, 1, 0, -1, 0, 0, 0, 0, 1] } }) as unknown as CarState;
  check(!t.hit(car(0, 0, 1000), box, 0) && t.hit(car(405, 0, 1000), box, 0) && t.hit(car(0, 0, 595), box, 0) && !t.hit(car(0, 700, 1000), box, 0) && !t.hit(car(640, 0, 1000), box, 0), 'touching the rim counts; through the middle, past the side and beyond do not');
  const m = new Touch([clampPiece({ kind: 'block', x: 0, y: 0, z: 0, w: 2000, l: 80, h: 100, lava: true, move: { dx: 0, dy: 0, dz: 0, period: 0, phase: 0, axis: 'z', rpm: 60 } })]); check(m.hit(car(800, 0, 50), box, 0) && !m.hit(car(800, 0, 50), box, 30) && m.hit(car(0, 800, 50), box, 30), 'moving lava is checked where it is now');
}
// ---- sports ----
{
  const d = fresh(); run(d, 'pitch', { sport: 'basketball' }); const g = d.zones.find((z) => z.kind === 'goal')!, w = world(d), r = new MiniGame(d.zones, d.map, w.ids[0], { game: 'goals', roundTime: 30 }); w.a.setExtraBall(0, true, { ...still0([g.x, g.y, g.z + 500]), vel: [0, 0, -1] }); w.play(r, 240, () => ({ throttle: 0.2 }), () => { const b = w.a.getState().balls[0].body.pos; if (process.env.DBG) console.log(b.map(Math.round), g.x, g.y, g.z); return false; });
  check(r.hud().clock.includes('points 2'), `a ball dropped through the hoop scores two (${r.hud().clock.replace(/ +/g, ' ')})`); w.a.destroy();
  for (const sport of ['custom', 'tennis', 'hockey', 'four', 'inside']) { const q = fresh(); run(q, 'pitch', { sport }); const p = problems(q); if (p.length) check(false, `${sport}: ${p}`); const v = world(q); v.play(null, 360, () => ({})); const b = v.a.getState().balls[0].body.pos, car = v.a.getState().cars[0].body.pos; if (b[2] < 0 || car[2] < 0 || car[2] > 60) check(false, `${sport}: ball at ${b.map(Math.round)}, car at ${car.map(Math.round)}`); v.a.destroy(); } check(true, 'every pitch holds its ball and cars');
  const h = fresh(); run(h, 'add_piece', { kind: 'wall', x: 500, y: 1000 }); run(h, 'add_zone', { kind: 'goal', y: 2000, more: { team: 0 } }); run(h, 'turn_copy'); const again = run(h, 'turn_copy'); check(h.pieces[1].x === -500 && h.pieces[1].y === -1000 && h.zones[1].team === 1 && /already/.test(again), 'the other side is an exact turned copy with teams swapped, and copying twice adds nothing');
}
// ---- party ----
{
  const m = structuredClone(BUILT_IN_MAPS.find((q) => q.id === 'sumorock')!), nav = navOf(m as unknown as Draft); let bots = 0; const len: number[] = [];
  for (let s = 1; s <= 3; s++) { const w = world(m, 6), r = new Sumo(nav, m.map, m.zones, -1, w.ids, { roundTime: 120, speed: 1600, seed: s }); len.push(w.play(r, 123 * 120, () => ({}))); bots += 6 - w.a.getState().cars.length; if (s === 1) check(w.a.getState().cars.length < 6, `sumo: ${w.res.title} ${w.res.detail}`); w.a.destroy(); }
  check(bots >= 3, `sumo bots knock each other out (${bots} over 3 rounds, ${len.map((q) => q.toFixed(0))} s)`);
  const b = fresh(); run(b, 'building', { cols: 5, rows: 4, seed: 3 }); const bn = navOf(b), hid = b.zones.filter((z) => z.kind === 'hide'), st = b.zones.find((z) => z.kind === 'start')!, f = bn.field(bn.nearest(st.x, st.y, st.z)), reach = hid.filter((z) => { const q = bn.nearest(z.x, z.y, z.z, 400); return q >= 0 && f[q] < Infinity; }).length; check(reach === 20, `every room of a building can be driven to (${reach}/20)`);
  const w = world(b, 5), r = new HideSeek(bn, b.zones, w.ids[0], w.ids.slice(1), { role: 'seek', hideTime: 12, roundTime: 180, seekSpeed: 1500, runSpeed: 1100, seed: 2 }), dr = new Driver(w.ids[0], bn); const t = w.play(r, 195 * 120, (q) => (r as unknown as { seek(c: unknown, m: CarState, d: Driver): Input }).seek(w.a.getState(), q, dr)); check(4 - r.hiders.size >= 2, `hide and seek works in a generated building (${4 - r.hiders.size}/4 found in ${t.toFixed(0)} s)`); w.a.destroy();
  const s = fresh(); run(s, 'add_piece', { kind: 'block', z: -60, w: 8000, l: 8000, h: 60 }); run(s, 'add_zone', { kind: 'start' }); const said = run(s, 'scatter', { count: 40, area: 7000 }); const cov = s.pieces.slice(1); check(cov.length > 25 && cov.every((p) => Math.hypot(p.x, p.y) > 250) && cov.every((p, i) => cov.every((q, j) => i === j || Math.hypot(p.x - q.x, p.y - q.y) > 200)), `scatter keeps things apart and off the start (${said})`); check(/^\d+ hiding/.test(run(s, 'hiding_spots', { count: 8 })), 'hiding spots are found on a scattered map');
}
// ---- twists ----
for (const id of TWISTS.map((t) => t.id).filter((q) => !['dark', 'size', 'seeker', 'hunter', 'powers'].includes(q))) {
  const a = sim.createArena(), cars = [a.addCar(0, 0), a.addCar(0, 1)], base = a.getConfig(), tw = new Twists({ [id]: TWISTS.find((t) => t.id === id)!.def }, base, true, 5), said: string[] = [], api: TwistApi = { setBall: (b) => a.setBall(b), setCar: (c) => a.setCar(c), config: (c) => a.setConfig({ ...a.getConfig(), ...c }), message: (t) => said.push(t) };
  a.resetKickoff(1); a.setCar({ ...a.getState().cars[0], body: { ...still0([0, -900, 17]), rot: [0, 1, 0, -1, 0, 0, 0, 0, 1] as never } }); tw.reset(api); let hold = 0, last = [0, 0, 0], shoved = false, g = new Set<number>(), swapped = false;
  for (let t = 0; t < 120 * 26; t++) { a.setInput(cars[0], id === 'freeze' || t < 400 ? { throttle: 1, boost: true } : {}); const x0 = a.getState().cars[0].body.pos[1]; a.step(1); const s = a.getState(); tw.tick(s, api); const n = a.getState(); if (Math.hypot(...n.ball.vel) === 0 && t > 300) hold++; if (Math.hypot(n.ball.vel[0] - s.ball.vel[0], n.ball.vel[1] - s.ball.vel[1]) > 500) shoved = true; g.add(Math.round(a.getConfig().gravityZ)); if (Math.abs(n.cars[0].body.pos[1] - x0) > 1000) swapped = true; last = n.ball.pos; } void last;
  const ok = { faster: tw.hits > 0, grow: a.getConfig().ballRadius > base.ballRadius + 3, freeze: hold > 200, gravity: g.size === 3, shove: shoved, swap: swapped }[id]; check(!!ok, `twist "${id}" does its thing (${tw.hits} hits, ball ${a.getConfig().ballRadius.toFixed(0)})`);
  tw.reset(api); if (a.getConfig().ballRadius !== base.ballRadius || a.getConfig().gravityZ !== base.gravityZ) check(false, `${id} isn't undone at kickoff`); a.destroy();
}
for (const k of [0.5, 2]) { const h = structuredClone(box), v = (q: number[]) => q.map((x) => x * k) as never, w = (q: typeof h.frontWheel) => ({ radius: q.radius * k, suspensionRest: q.suspensionRest * k + 14.3 * (1 - k), offset: v(q.offset) }), a = sim.createArena(), id = a.addCarCustom({ size: v(h.size), offset: v(h.offset), frontWheel: w(h.frontWheel), backWheel: w(h.backWheel) }, 0); a.resetKickoff(1); a.step(120); const y0 = a.getState().cars[0].body; for (let t = 0; t < 240; t++) { a.setInput(id, { throttle: 1 }); a.step(1); } const y1 = a.getState().cars[0].body; check(Math.hypot(y1.pos[0] - y0.pos[0], y1.pos[1] - y0.pos[1]) > 800 && y1.rot[8] > 0.95, `a car at ${k}× size drives (${Math.hypot(y1.vel[0], y1.vel[1]).toFixed(0)} uu/s, rides at ${y1.pos[2].toFixed(0)})`); a.destroy(); }
// ---- seeker ball ----
{
  const goalOf = (t: number) => [0, t === 0 ? 5300 : -5300, 150]; let in0 = 0, n = 0, fast = 0;
  for (const [x, y, vx, vy] of [[0, 0, 300, 1200], [2000, -2000, -900, 900], [-3000, 1000, 900, 900], [1500, 2500, 1200, 700], [3000, -3500, 0, 1300]]) { // hit by blue: does it find the far goal by itself?
    const a = sim.createArena(), id = a.addCar(0, 0), h = new Homing(); a.resetKickoff(1); a.setBall({ ...still0([x, y, 300]), vel: [vx, vy, 100] as never }); a.setCar({ ...a.getState().cars[0], body: still0([-3500, -4500, 17]) as never }); h.team = 0; h.hits = 1; n++;
    for (let t = 0; t < 1200; t++) { a.step(1); const s = a.getState(), v = h.tick(s.ball, 91, s.cars, goalOf); if (v) a.setBall({ ...s.ball, vel: v }); fast = Math.max(fast, Math.hypot(...a.getState().ball.vel)); if (a.pollEvents().some((e) => e.type === 1 && e.a === 0)) { in0++; break; } } void id; a.destroy();
  }
  check(in0 >= 3, `the seeker ball finds the goal on its own (${in0}/${n} in 10 s, up to ${fast.toFixed(0)} uu/s)`);
  // shots at a goalkeeper, then a match between bots
  const pr = sim.createArena(), hid = sim.createArena({ boostUsedPerSecond: 0 }), practice = { arena: hid, id: hid.addCar(0, 0), radius: 91 }; let sd = 7; const rnd = () => { sd = (Math.imul(sd, 48271) + 11) >>> 0; return (sd >>> 4) / 0x10000000; };
  const saves = [0, 0]; for (const skill of [0, 2]) { sd = 7; for (let n = 0; n < 40; n++) {
    const a = sim.createArena({ boostUsedPerSecond: 0 }), id = a.addCar(0, 1), h = new Homing(), k = new Keeper(5, skill), ang = (rnd() - 0.5) * 2; a.resetKickoff(1); h.team = 0; h.hits = 1 + Math.floor(rnd() * 14); const h0 = h.hits; let path = predictBall(pr, a.getState().ball);
    a.setCar({ ...a.getState().cars[0], body: { ...still0([(rnd() - 0.5) * 900, 4700 - rnd() * 900, 17]), rot: [0, -1, 0, 1, 0, 0, 0, 0, 1] as never } }); a.setBall({ ...still0([(rnd() - 0.5) * 6000, -4000 + rnd() * 4500, 150 + rnd() * 600]), vel: [Math.sin(ang) * h.speed, Math.cos(ang) * h.speed, (rnd() - 0.3) * 700] as never });
    for (let t = 0; t < 1080; t++) { const s = a.getState(); if (t % 6 === 0) path = predictBall(pr, s.ball, (b, q) => ({ ...b, vel: h.steer(b, goalOf(h.team), q) })); a.setInput(id, k.act(s.cars[0], s.ball, h, path, t, goalOf, practice) ?? {}); a.step(1); const q = a.getState(), v = h.tick(q.ball, 91, q.cars, goalOf); if (v) a.setBall({ ...q.ball, vel: v }); if (a.pollEvents().some((e) => e.type === 1)) break; if (h.hits > h0 && q.ball.pos[1] < 3000 && q.ball.vel[1] < 0) { saves[skill / 2]++; break; } }
    a.destroy(); } }
  check(saves[1] >= 35 && saves[0] >= 24 && saves[0] < saves[1], `goalkeepers save seeker shots: All-Star ${saves[1]}/40, Rookie ${saves[0]}/40`);
  const a = sim.createArena({ boostUsedPerSecond: 0 }), bots = [0, 1, 2, 3].map((i) => new Bot(a.addCar(0, i % 2), i % 2, 'pro', i + 1)), ids = a.getState().cars.map((c) => c.id), ks = ids.map((id, i) => new Keeper(id, 1, i >> 1)), h = new Homing(), r: number[] = []; let path = predictBall(pr, a.getState().ball); a.resetKickoff(3);
  for (let t = 0; t < 120 * 150; t++) { const s = a.getState(); if (t % 6 === 0) path = predictBall(pr, s.ball, h.team >= 0 ? (b, k) => ({ ...b, vel: h.steer(b, goalOf(h.team), k) }) : undefined); bots.forEach((b, i) => a.setInput(ids[i], ks[i].act(s.cars[i], s.ball, h, path, t, goalOf, practice) ?? b.act(s, path))); a.step(1); const q = a.getState(), v = h.tick(q.ball, 91, q.cars, goalOf); if (v) a.setBall({ ...q.ball, vel: v }); if (a.pollEvents().some((e) => e.type === 1)) { r.push(h.hits); a.resetKickoff(t); h.reset(); bots.forEach((b) => b.reset()); ks.forEach((k) => k.reset()); } }
  const avg = [...r, h.hits].reduce((x, y) => x + y, 0) / (r.length + 1); check(avg >= 6, `2v2 bots rally: ${avg.toFixed(1)} touches a goal (${r.join(', ')}, then ${h.hits})`); a.destroy(); pr.destroy(); hid.destroy();
}
// ---- the seeker that hunts players ----
{
  const face = (a: ReturnType<typeof sim.createArena>, id: number, x: number, y: number, vy = 0) => a.setCar({ ...a.getState().cars.find((c) => c.id === id)!, body: { ...still0([x, y, 17]), rot: [0, -1, 0, 1, 0, 0, 0, 0, 1] as never, vel: [0, vy, 0] as never } });
  const go = (drive: Input, vy: number, side = 0) => { const a = sim.createArena(), foe = a.addCar(0, 0), me = a.addCar(0, 1), h = new Hunter(); a.resetKickoff(1); face(a, foe, 3000, -4500); face(a, me, 0, 3000, vy); h.team = 0; a.setBall({ ...still0([side, -1500, 93]), vel: [0, 900, 0] as never }); let caught = -1, turned = -1, closest = 1e9; for (let t = 0; t < 1200 && caught < 0 && turned < 0; t++) { a.setInput(me, drive); a.step(1); const s = a.getState(), r = h.tick(s.ball, 91, s.cars); if (r.vel) a.setBall({ ...s.ball, vel: r.vel }); if (r.caught === me) caught = t; if (h.team === 1) turned = t; closest = Math.min(closest, Math.hypot(...[0, 1, 2].map((k) => s.ball.pos[k] - s.cars[1].body.pos[k]))); } let after = false; if (turned >= 0) for (let t = 0; t < 240; t++) { a.step(1); const s = a.getState(), r = h.tick(s.ball, 91, s.cars); if (r.vel) a.setBall({ ...s.ball, vel: r.vel }); after ||= r.marked === foe; } a.destroy(); return { caught, turned, after, closest }; };
  const parked = go({}, 0, 1500), hit = go({ throttle: 1, boost: true }, -900); check(parked.caught > 0 && parked.turned < 0, `player seeker: a parked car gets caught (${(parked.caught / 120).toFixed(1)} s)`); check(hit.turned > 0 && hit.caught < 0 && hit.after, `driving into it turns it on the other team (${JSON.stringify(hit)})`);
  const a = sim.createArena({ boostUsedPerSecond: 0 }), pr = sim.createArena(), bots = [0, 1, 2, 3].map((i) => new Bot(a.addCar(0, i % 2), i % 2, 'pro', i + 1)), ids = a.getState().cars.map((c) => c.id), h = new Hunter(); let path = predictBall(pr, a.getState().ball), caught = 0, hits = 0, goals = 0, was = 0; a.resetKickoff(3);
  for (let t = 0; t < 120 * 120; t++) { const s = a.getState(); let n = 0; if (t % 6 === 0) path = predictBall(pr, s.ball, (b, k) => { n += k; const at = h.aim(s.cars, n); return at ? { ...b, vel: h.steer(b, at, k) } : b; }); bots.forEach((b, i) => a.setInput(ids[i], b.act(s, path))); a.step(1); const q = a.getState(), r = h.tick(q.ball, 91, q.cars); if (r.vel) a.setBall({ ...q.ball, vel: r.vel }); if (r.caught !== null) caught++; if (h.hits > was) hits++; was = h.hits; if (a.pollEvents().some((e) => e.type === 1)) { goals++; a.resetKickoff(t); h.reset(); was = 0; bots.forEach((b) => b.reset()); } }
  check(hits > caught && hits > 15 && goals > 0, `bots play it 2v2 for 2 minutes: ${hits} hit back, ${caught} caught, ${goals} goals`); a.destroy(); pr.destroy();
  const both = clampMap({ ...DEFAULT_MAP, twists: { seeker: 1, hunter: 1 } }), d = fresh(); run(d, 'twist_seeker'); run(d, 'twist_hunter'); check(Object.keys(both.twists!).length === 1 && Object.keys(d.map.twists!).join() === 'hunter', 'the ball seeks goals or players, never both');
}
// ---- power-ups ----
{
  const failed: string[] = [];
  for (const p of POWERS) {
    const a = sim.createArena(), me = a.addCar(0, 0), foe = a.addCar(0, 1), pw = new Powers(8, true, me, 1); a.resetKickoff(1); const put = (i: number, x: number, y: number) => a.setCar({ ...a.getState().cars.find((c) => c.id === i)!, body: { ...still0([x, y, 17]), rot: [0, 1, 0, -1, 0, 0, 0, 0, 1] as never } }); put(me, 0, -1000); put(foe, 600, -900); a.setBall({ ...still0([0, 0, 93]), vel: [0, 0, -1] as never }); if (p.id === 'sticky') a.setBall({ ...still0([0, -830, 100]), vel: [0, 0, -1] as never });
    const api: PowerApi = { setBall: (b) => a.setBall(b), setCar: (c) => a.setCar(c), message: () => {}, fx: () => {} }; pw.give(me, p.id); pw.give(foe, 'dash'); const s0 = a.getState(); pw.tick(s0, true, api, 91); const used = !pw.state(me).power; let ok = false; const car = (i: number) => a.getState().cars.find((c) => c.id === i)!.body, gap = () => Math.hypot(...[0, 1, 2].map((k) => car(me).pos[k] - a.getState().ball.pos[k])), g0 = 900; let lo = 1e9, hold = 0, up = 0;
    for (let t = 0; t < 400; t++) { a.setInput(me, p.id === 'sticky' ? { throttle: 1, steer: 0.4 } : {}); a.step(1); pw.tick(a.getState(), false, api, 91); lo = Math.min(lo, gap()); if (a.getState().ball.vel.every((v) => v === 0)) hold++; up = Math.max(up, a.getState().ball.pos[2]); if (t === 30) ok ||= { punch: a.getState().ball.vel[1] > 1500, shove: Math.hypot(...car(foe).vel) > 700, swap: Math.abs(car(me).pos[0] - 600) < 250 && Math.abs(car(foe).pos[0]) < 250, dash: car(me).vel[1] > 1000 }[p.id as 'punch'] ?? false; if (t === 395 && p.id === 'sticky') ok = gap() < 230 && Math.hypot(...car(me).vel) > 300; }
    if (p.id === 'freeze') ok = hold > 200; if (p.id === 'magnet' || p.id === 'grapple') ok = lo < g0 * 0.35; if (p.id === 'twister') ok = up > 250; if (!used || !ok) failed.push(`${p.id} (used ${used}, closest ${lo.toFixed(0)}, up ${up.toFixed(0)}, held ${hold})`); a.destroy();
  }
  check(!failed.length, failed.length ? `powers not working: ${failed.join(', ')}` : `all ${POWERS.length} powers do what they say`);
  const a = sim.createArena(), pr = sim.createArena(), bots = [0, 1, 0, 1].map((t, i) => new Bot(a.addCar(0, t), t, 'pro', i + 1)), ids = a.getState().cars.map((c) => c.id), pw = new Powers(4, true, -1, 2), used = new Set<string>(); a.resetKickoff(1); let path = predictBall(pr, a.getState().ball), bad = false, goals = 0;
  for (let t = 0; t < 120 * 120; t++) { const s = a.getState(); if (t % 6 === 0) path = predictBall(pr, s.ball); bots.forEach((b, i) => a.setInput(ids[i], b.act(s, path))); a.step(1); pw.tick(a.getState(), false, { setBall: (b) => a.setBall(b), setCar: (c) => a.setCar(c), message: () => {}, fx: (k) => used.add(k) }, 91); const q = a.getState(); if (![...q.ball.pos, ...q.cars.flatMap((c) => c.body.pos)].every((v) => Number.isFinite(v) && Math.abs(v) < 7000)) bad = true; if (a.pollEvents().some((e) => e.type === 1)) { goals++; a.resetKickoff(t); pw.reset(); } }
  check(used.size >= 6 && !bad, `bots use ${used.size} different powers in a 2v2 and nothing leaves the pitch (${goals} goals; ${[...used].join(', ')})`); a.destroy(); pr.destroy();
}
// ---- templates and sharing ----
for (const m of BUILT_IN_MAPS) { const p = problems(m as unknown as Draft); if (p.filter((q) => !/needs a jump/.test(q)).length) check(false, `${m.name}: ${p}`); if (m.pieces.length > 1000 || m.zones.length > 300) check(false, `${m.name} is too big to share`); }
{ const m = BUILT_IN_MAPS.find((q) => q.id === 'tumble')!, back = await importMod(await exportMod({ ...structuredClone(DEFAULT_CREATIVE), map: { ...m.map, twists: { faster: 9 } }, pieces: m.pieces, zones: m.zones })); check(JSON.stringify(back.pieces) === JSON.stringify(m.pieces) && back.map.twists?.faster === 9 && JSON.stringify(back.zones) === JSON.stringify(m.zones), 'roads, moving parts and twists survive an .olmod');
  const tw = await importMod(await exportMod({ ...structuredClone(DEFAULT_CREATIVE), map: clampMap({ ...DEFAULT_MAP, twists: { dark: 1 } }) })); check(tw.map.twists?.dark === 1, 'a twist on the plain stadium is saved too'); const e = describe(m as unknown as Draft); check(e.pieces.length === m.pieces.length && JSON.stringify(e).length < 20000, `a map can be described in ${JSON.stringify(e).length} characters`); }
console.log(fails ? `BUILD TEST FAILED (${fails})` : 'BUILD TEST PASS'); process.exit(fails ? 1 : 0);

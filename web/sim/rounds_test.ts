// Round-based modes in the real sim: every template can be played, bots hide, search and catch, minigames end.
import { readFile } from 'node:fs/promises';
import { OpenLeagueSim, Mode, type CarState, type Input } from './openleague-sim.ts';
import { pieceTriangles, orientedTriangles, isMoving, motionOf, ballSlots, ballHome, clampMap, clampZone, DEFAULT_MAP } from '../src/pieces.ts';
import { Course, type CourseApi } from '../src/course.ts';
import { BUILT_IN_MAPS, type BuiltInMap } from '../src/maps.ts';
import { Nav } from '../src/nav.ts';
import { Driver, HideSeek, MiniGame, type Round, type RoundApi } from '../src/rounds.ts';
import { exportMod, importMod } from '../src/mod.ts';
import { DEFAULT_CREATIVE } from '../src/settings.ts';

let fails = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const sim = await OpenLeagueSim.load(await readFile(process.argv[2] ?? 'build/wasm/openleague_sim.wasm'));
const still0 = (p: number[]) => ({ pos: [p[0], p[1], p[2]] as [number, number, number], vel: [0, 0, 0] as [number, number, number], angVel: [0, 0, 0] as [number, number, number], rot: [1, 0, 0, 0, 1, 0, 0, 0, 1] as never });

function setup(m: BuiltInMap, cars: number) {
  const still = m.pieces.filter((p) => !p.ghost && !isMoving(p)).map((p) => pieceTriangles(p)), all = new Float32Array(still.reduce((n, t) => n + t.length, 0)); let o = 0; for (const t of still) { all.set(t, o); o += t.length; }
  const a = sim.createArena({ mode: m.map.base === 'open' ? Mode.Void : Mode.Soccar });
  a.edit(() => {
    if (all.length) a.addStaticMesh(all); for (const p of m.pieces.filter((q) => !q.ghost && isMoving(q))) a.addMover(orientedTriangles(p), motionOf(p));
    for (const s of ballSlots(m.zones)) { const b = m.zones[s.zone].ball!; a.addBall({ radius: b.radius, mass: b.mass, maxSpeed: b.maxSpeed, drag: b.drag, restitution: b.bounce, friction: b.friction, hitForceScale: b.hit, gravityScale: b.gravity }, false, still0(ballHome(m.zones[s.zone]))); }
  });
  a.enableBall(m.map.ball); const ids = Array.from({ length: cars }, () => a.addCar(0, 0)); a.resetKickoff(1);
  const t0 = performance.now(), nav = new Nav(all, m.map.base === 'arena', m.zones.filter((z) => z.kind === 'start').map((z) => [z.x, z.y, z.z])), ms = performance.now() - t0;
  const c = new Course(m.zones, m.map, ids[0]), log: string[] = [];
  let round: Round | null = null; const res = { title: '', detail: '', score: null as number | null };
  const capi: CourseApi = { setCar: (x) => a.setCar(x), setBall: (p, v) => a.setBall({ ...a.getState().ball, pos: p as never, vel: v as never }), setExtra: (i, p, v) => a.setExtraBall(i, !!p, p ? { ...still0(p), vel: v as never } : undefined), message: (t) => log.push(t), goal: (_t, k) => { if (round?.goal() && k !== undefined && k >= 0) c.sendHome(k, capi); }, enter: () => {} };
  const api: RoundApi = { touching: () => false, setCar: (x) => a.setCar(x), removeCar: (i) => a.removeCar(i), message: (t) => log.push(t), throwBall: (n, p) => { c.throwAt(n, p, capi); }, end: (title, detail, score) => Object.assign(res, { title, detail, score }) };
  c.restart(a.getState(), capi);
  const run = (r: Round, ticks: number, player: (me: CarState, t: number) => Input, each?: () => void) => {
    round = r; let t = 0;
    for (; t < ticks && !r.over; t++) { const cur = a.getState(), me = cur.cars.find((q) => q.id === ids[0])!; const inp = r.bots(cur); inp.set(ids[0], r.frozen(ids[0]) ? {} : player(me, t)); for (const [i, v] of inp) if (cur.cars.some((q) => q.id === i)) a.setInput(i, v); a.step(1); const s = a.getState(); r.tick(s, api); c.tick(a.getState(), capi); each?.(); }
    return t / 120;
  };
  return { a, ids, nav, c, api, res, log, run, ms, zones: m.zones };
}
const byId = (id: string) => structuredClone(BUILT_IN_MAPS.find((m) => m.id === id)!);
const opts = { hideTime: 12, roundTime: 180, seekSpeed: 1900, runSpeed: 1200 };

// ---- hide and seek ----
for (const id of ['yard', 'city']) {
  const m = byId(id);
  { // the player hides (parked at a spot): does the bot find people?
    let caught = 0; const times: number[] = [];
    for (let seed = 1; seed <= 3; seed++) {
      const w = setup(m, 5), r = new HideSeek(w.nav, m.zones, w.ids[0], w.ids.slice(1), { ...opts, role: 'hide', seed });
      if (seed === 1) check(w.nav.nodes.length > 400 && w.ms < 1500, `${m.name}: nav grid has ${w.nav.nodes.length} places in ${w.ms.toFixed(0)} ms, ${r.spots.length} hiding spots`);
      const d = new Driver(w.ids[0], w.nav); let went = false, moved = 0; const at0 = w.a.getState().cars.map((c) => c.body.pos);
      const secs = w.run(r, 200 * 120, (me, t) => { if (!went) { d.go(me, r.spots[(seed * 5) % r.spots.length]); went = true; } return d.input(me, 1400, null, w.api); }, () => { if (r.phase === 'hide') moved = w.a.getState().cars.filter((c, i) => Math.hypot(c.body.pos[0] - at0[i][0], c.body.pos[1] - at0[i][1]) > 300).length; });
      if (seed === 1) check(moved === 4, `${m.name}: during the count the hiders leave and the seeker waits (${moved} moved)`);
      if (w.res.title === 'Found!') caught++; times.push(secs); console.log(`       seed ${seed}: ${w.res.title} ${w.res.detail} after ${secs.toFixed(0)} s, ${r.hiders.size} left`); w.a.destroy();
    }
    check(caught >= 1, `${m.name}: the bot seeker catches a parked player in ${caught} of 3 rounds`);
  }
  { // the player seeks, driven by the same search code: hiders must be findable but not free
    const w = setup(m, 5), r = new HideSeek(w.nav, m.zones, w.ids[0], w.ids.slice(1), { ...opts, role: 'seek', seed: 7 }), d = new Driver(w.ids[0], w.nav), first: number[] = [];
    let n = 4; const secs = w.run(r, 200 * 120, (me) => (r as unknown as { seek(c: unknown, m: CarState, d: Driver): Input }).seek(w.a.getState(), me, d), () => { if (r.hiders.size < n) { n = r.hiders.size; first.push(Math.round(w.c.clock ?? 0)); } });
    check(4 - r.hiders.size >= 2, `${m.name}: seeking finds ${4 - r.hiders.size}/4 in ${secs.toFixed(0)} s (${w.res.title})`); w.a.destroy();
  }
}
{ // same seed, same round
  const hash = () => { const m = byId('yard'), w = setup(m, 4), r = new HideSeek(w.nav, m.zones, w.ids[0], w.ids.slice(1), { ...opts, role: 'hide', seed: 3 }); w.run(r, 3000, () => ({})); const h = w.a.getState().cars.map((c) => c.body.pos.map((v) => v.toFixed(3)).join()).join('|'); w.a.destroy(); return h; };
  check(hash() === hash(), 'the same seed plays out the same round');
}
// ---- time trial and coins, driven by the path follower ----
{
  const m = byId('firstlap'), w = setup(m, 1), d = new Driver(w.ids[0], w.nav); let k = -1;
  const gates = [...w.c.checkpoints, m.zones.find((z) => z.kind === 'finish')!];
  for (let t = 0; t < 120 * 90 && !w.c.done; t++) { const me = w.a.getState().cars[0]; if (k !== w.c.passed || d.arrived) { k = w.c.passed; const g = gates[k]; d.go(me, w.nav.nearest(g.x, g.y, g.z)); } w.a.setInput(w.ids[0], d.input(me, 1700, null, null)); w.a.step(1); w.c.tick(w.a.getState(), { setCar: (x) => w.a.setCar(x), setBall() {}, setExtra() {}, message() {}, goal() {}, enter() {} }); }
  check(w.c.done, `First Lap can be finished (${((w.c.clock ?? 0) / 120).toFixed(1)} s, ${w.c.passed}/3 checkpoints)`); w.a.destroy();
}
{
  const m = byId('coins'), w = setup(m, 1), r = new MiniGame(m.zones, m.map, w.ids[0], { game: 'coins', roundTime: 300 }), d = new Driver(w.ids[0], w.nav); let goal = -1;
  const secs = w.run(r, 300 * 120, (me) => {
    if (goal < 0 || r.taken.has(goal) || d.arrived) { let best = Infinity; const f = w.nav.field(w.nav.nearest(...(me.body.pos as [number, number, number]))); m.zones.forEach((z, i) => { if (z.kind === 'coin' && !r.taken.has(i)) { const n = w.nav.nearest(z.x, z.y, z.z); if (n >= 0 && f[n] < best) { best = f[n]; goal = i; } } }); const z = m.zones[goal]; d.go(me, w.nav.nearest(z.x, z.y, z.z)); }
    const z = m.zones[goal]; const near = Math.hypot(z.x - me.body.pos[0], z.y - me.body.pos[1]); return d.input(me, near < 500 ? 450 : 1300, near < 260 ? [z.x, z.y] : null, null);
  });
  check(r.taken.size === r.coins, `Coin Rush: a simple bot gets ${r.taken.size}/${r.coins} coins in ${secs.toFixed(0)} s (limit ${m.map.rules.roundTime}) [${m.zones.filter((z, i) => z.kind === 'coin' && !r.taken.has(i)).map((z) => z.name)}]`);
  const w2 = setup(m, 1), r2 = new MiniGame(m.zones, m.map, w2.ids[0], { game: 'coins', roundTime: 10 }); const s2 = w2.run(r2, 3000, () => ({ throttle: 1 })); check(w2.res.title === 'Time is up' && s2 < 12, `coins: the clock runs out (${s2.toFixed(1)} s)`); w.a.destroy(); w2.a.destroy();
}
{
  const m = byId('dodgeball'), play = (f: (me: CarState, t: number) => Input) => { const w = setup(m, 1), r = new MiniGame(m.zones, m.map, w.ids[0], { game: 'survive', roundTime: 1 }); const s = w.run(r, 120 * 120, f); w.a.destroy(); return { s, t: w.res.title }; };
  const parked = play(() => ({})), circle = play(() => ({ throttle: 0.6, steer: 1 })), fall = play(() => ({ throttle: 1 }));
  check(parked.t === 'You got hit!' && parked.s < 40, `Dodgeball: standing still loses after ${parked.s.toFixed(1)} s`);
  check(circle.s > 4, `Dodgeball: driving in circles lasts ${circle.s.toFixed(1)} s (${circle.t})`); check(fall.t === 'You fell!', `Dodgeball: driving off the edge ends it (${fall.t})`);
}
{
  const m = byId('goalrush'), w = setup(m, 1), r = new MiniGame(m.zones, m.map, w.ids[0], { game: 'goals', roundTime: 60 });
  const s = w.run(r, 80 * 120, (me) => { const b = w.a.getState().balls.filter((q) => q.active).map((q) => q.body.pos).sort((p, q) => Math.hypot(p[0] - me.body.pos[0], p[1] - me.body.pos[1]) - Math.hypot(q[0] - me.body.pos[0], q[1] - me.body.pos[1]))[0]; return b ? { throttle: 1, steer: Math.max(-1, Math.min(1, 3 * Math.atan2(Math.sin(Math.atan2(b[1] - me.body.pos[1], b[0] - me.body.pos[0]) - Math.atan2(me.body.rot[1], me.body.rot[0])), Math.cos(Math.atan2(b[1] - me.body.pos[1], b[0] - me.body.pos[0]) - Math.atan2(me.body.rot[1], me.body.rot[0]))))) } : { throttle: 1 }; });
  check(w.res.title === 'Time is up' && (w.res.score ?? 0) > 0, `Goal Rush: chasing the nearest ball scores ${w.res.score} in ${s.toFixed(0)} s`); w.a.destroy();
}
// ---- saving and sharing ----
{
  const m = byId('city'), z = [clampZone({ kind: 'coin' }), clampZone({ kind: 'hide' })], back = await importMod(await exportMod({ ...structuredClone(DEFAULT_CREATIVE), map: m.map, pieces: m.pieces, zones: z }));
  check(back.map.mode === 'hide' && back.map.rules.role === 'hide' && back.zones.map((q) => q.kind).join() === 'coin,hide', 'mode, rules and new zones survive an .olmod');
  check(clampMap({ base: 'open' }, [{ kind: 'finish' }]).mode === 'trials' && clampMap({ ...DEFAULT_MAP, rules: { hiders: 900 } as never }).rules.hiders === 7, 'old maps with a finish become time trials; silly rules are clamped');
  check(['default', 'trials', 'hide', 'mini'].every((k) => BUILT_IN_MAPS.some((b) => b.mode === k && b.map.mode === k)), 'every mode has a template');
}
console.log(fails ? `ROUNDS TEST FAILED (${fails})` : 'ROUNDS TEST PASS'); process.exit(fails ? 1 : 0);

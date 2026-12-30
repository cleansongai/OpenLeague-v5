// The taken-apart stadium: same faces as the built-in one, same bounces, same pads and goals.
import { readFileSync } from 'node:fs';
import { OpenLeagueSim, Mode, type Arena } from './openleague-sim.ts';
import { DEFAULT_MAP, clampPiece, clampZone, pieceTriangles, inZone, mainBall, ballSlots, clampMap } from '../src/pieces.ts';
import { stadiumLayout } from '../src/stadium.ts'; import { run, problems, type Draft } from '../src/commands.ts';
let fails = 0; const check = (ok: boolean, m: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${m}`); if (!ok) fails++; };
const sim = await OpenLeagueSim.load(readFileSync(process.argv[2])), lay = stadiumLayout(), pieces = lay.pieces.map((p) => clampPiece(p)), zones = lay.zones.map((z) => clampZone(z));
const tris = pieces.map((p) => pieceTriangles(p)), all = new Float32Array(tris.reduce((a, t) => a + t.length, 0)); { let o = 0; for (const t of tris) { all.set(t, o); o += t.length; } }
// every corner of the built-in mesh is on the parts, and the other way round (planes aside)
const key = (x: number, y: number, z: number) => [x, y, z].map((v) => Math.round(v / 2)).join(), real = sim.arenaMesh(), near = (s: Float32Array, x: number, y: number, z: number) => { for (let i = 0; i < s.length; i += 3) if (Math.abs(s[i] - x) < 0.5 && Math.abs(s[i + 1] - y) < 0.5 && Math.abs(s[i + 2] - z) < 0.5) return true; return false; };
const count = (s: Float32Array, t: Float32Array) => { const seen = new Set<string>(); let miss = 0; for (let i = 0; i < s.length; i += 3) { const k = key(s[i], s[i + 1], s[i + 2]); if (seen.has(k)) continue; seen.add(k); if (!near(t, s[i], s[i + 1], s[i + 2])) miss++; } return miss; };
check(count(real, all) === 0, `all corners of the built-in arena are on the parts (${real.length / 9} triangles)`);
{ const walls = new Float32Array(tris.filter((_, i) => ['side', 'corner', 'end', 'goal'].includes(pieces[i].part!)).flatMap((t) => [...t])); check(count(walls, real) === 0, 'and the parts add none of their own'); }
const area = (s: Float32Array) => { let a = 0; for (let i = 0; i < s.length; i += 9) { const u = [0, 1, 2].map((k) => s[i + 3 + k] - s[i + k]), v = [0, 1, 2].map((k) => s[i + 6 + k] - s[i + k]); a += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; } return a; };
{ const w = area(new Float32Array(tris.filter((_, i) => ['side', 'corner', 'end', 'goal'].includes(pieces[i].part!)).flatMap((t) => [...t]))) - 2 * 7936 * 2048; check(Math.abs(w / area(real) - 1) < 0.001, `same surface (${(100 * w / area(real)).toFixed(2)}%)`); }
// pads
{ const a = sim.createArena(), p = a.pads(), b = zones.filter((z) => z.kind === 'boost'); check(b.length === 34 && p.every((q) => b.some((z) => z.x === q.pos[0] && z.y === q.pos[1] && (z.power === 100) === q.big)), 'all 34 boost pads are in place'); a.destroy(); }
// bounces
const build = (parts: boolean) => { const a = sim.createArena({ mode: parts ? Mode.Void : Mode.Soccar }); if (parts) a.addStaticMesh(all); return a; };
const rot = [1, 0, 0, 0, 1, 0, 0, 0, 1] as any, shoot = (a: Arena, p: number[], v: number[], n: number) => { a.setBall({ pos: p as any, vel: v as any, angVel: [0, 0, 0], rot }); const out: number[][] = []; for (let i = 0; i < n; i++) { a.step(1); out.push([...a.getState().ball.pos]); } return out; };
{ const A = build(false), B = build(true); let seed = 5, worst = 0, escaped = 0, sum = 0, N = 60; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647 * 2 - 1;
  for (let i = 0; i < N; i++) { const p = [r() * 2500, r() * 3500, 300 + Math.abs(r()) * 1300], v = [r() * 4000, r() * 4000, r() * 2500], a = shoot(A, p, v, 180), b = shoot(B, p, v, 180); // up to a goal, where the built-in one stops the ball
    let d = 0; for (let k = 0; k < 180; k++) { if (Math.abs(a[k][1]) > 5100) break; d = Math.hypot(a[k][0] - b[k][0], a[k][1] - b[k][1], a[k][2] - b[k][2]); } sum += d; worst = Math.max(worst, d); const e = b[179]; if (Math.abs(e[0]) > 4100 || Math.abs(e[1]) > 6000 || e[2] < 0 || e[2] > 2050) escaped++; }
  check(escaped === 0, `none of ${N} hard shots leaves the parts`); check(sum / N < 60, `and they bounce like the built-in stadium (after 1.5 s: ${(sum / N).toFixed(1)} uu apart on average, ${worst.toFixed(0)} at most)`); }
{ const A = build(true); const s = shoot(A, [0, 4000, 300], [0, 3000, 0], 120), g = zones.find((z) => z.kind === 'goal' && z.team === 0)!; check(s.some((p) => inZone(g, p[0], p[1], p[2])), 'a shot into the orange goal is in the goal zone'); }
// a car drives the same way: flat out up the side wall
{ const go = (parts: boolean) => { const a = build(parts), id = a.addCar(0, 0), c = a.getState().cars[0]; a.setCar({ ...c, boost: 100, onGround: true, body: { pos: [0, -1000, 17], vel: [0, 0, 0], angVel: [0, 0, 0], rot } }); for (let i = 0; i < 420; i++) { a.setInput(id, { throttle: 1, boost: true }); a.step(1); } return a.getState().cars[0].body.pos; }; const a = go(false), b = go(true); check(b[2] > 300 && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 150, `a car climbs the wall the same way (z ${a[2].toFixed(0)} and ${b[2].toFixed(0)})`); }
// main ball physics
{ const a = sim.createArena({ ballGravityScale: 0 }), f = shoot(a, [0, 0, 1000], [0, 0, -1], 240); check(f[239][2] > 990, 'the main ball can float'); const h = (b: number) => { const q = sim.createArena({ ballRestitution: b }), s = shoot(q, [0, 0, 800], [0, 0, -1], 260); return Math.max(...s.slice(200).map((p) => p[2])); }; check(h(0.95) > h(0.6) + 150 && h(0.6) > h(0.1) + 50, 'and bounce more or less');
  const snap = a.snapshot(); a.step(60); const x = a.getState().ball.pos[2]; a.restore(snap); a.step(60); check(a.getState().ball.pos[2] === x && a.getConfig().ballGravityScale === 0, 'rewinding keeps its physics'); }
// the command
{ const d: Draft = { name: 'S', physics: {}, map: structuredClone(DEFAULT_MAP), pieces: [], zones: [] } as any; run(d, 'take_apart'); check(d.pieces.length === 12 && d.zones.length === 36 && d.map.base === 'open' && d.map.pitch === true && clampMap(d.map).pitch === true, 'take_apart swaps the stadium for its parts'); check(problems(d).length === 0, `the map check is happy ${problems(d)}`); let no = false; try { run(d, 'take_apart'); } catch { no = true; } check(no, 'only once');
  d.zones.push(clampZone({ kind: 'ball', main: true, name: 'Main ball' })); check(ballSlots(d.zones).length === 0 && !!mainBall(d.zones, d.map), 'the main ball is not an extra ball'); run(d, 'remove', { zones: [d.zones.length - 1] }); check(d.map.ball === false, 'removing it turns the ball off'); }
console.log(fails ? `STADIUM TEST FAILED (${fails})` : 'STADIUM TEST PASS'); process.exit(fails ? 1 : 0);

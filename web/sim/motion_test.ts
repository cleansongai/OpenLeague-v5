// The light state used online: small, quick to apply, and close enough that two games stay together.
import { readFileSync } from 'node:fs'; import { OpenLeagueSim, Mode, type Arena } from './openleague-sim.ts';
let fails = 0; const check = (ok: boolean, m: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${m}`); if (!ok) fails++; };
const s = await OpenLeagueSim.load(readFileSync(process.argv[2])), mk = (balls = 0) => { const a = s.createArena({ mode: Mode.Soccar }); a.edit(() => { for (let i = 0; i < balls; i++) a.addBall({ radius: 91, mass: 30, maxSpeed: 6000, drag: .03, restitution: .6, friction: .35, hitForceScale: 1, gravityScale: 1 }, i > 0, { pos: [i * 400, 500, 300], vel: [0, 0, 0], angVel: [0, 0, 0], rot: [1, 0, 0, 0, 1, 0, 0, 0, 1] }); }); const ids = Array.from({ length: 6 }, (_, i) => a.addCar(i % 5, i & 1)); a.resetKickoff(1); return { a, ids }; };
const drive = (q: { a: Arena; ids: number[] }, t: number) => { for (const id of q.ids) q.a.setInput(id, { throttle: 1, steer: Math.sin(t / 40 + id), pitch: -1, jump: (t + id * 17) % 110 < 6 || (t + id * 17) % 110 === 12, boost: t % 200 < 80 }); q.a.step(1); };
for (const balls of [0, 3]) {
  const A = mk(balls), B = mk(balls); let t = 0, worst = 0, sum = 0, n = 0; for (; t < 400; t++) drive(A, t);
  for (let k = 0; k < 60; k++) { // a packet, then 12 ticks (100 ms) of guessing ahead
    if (!B.a.setMotion(A.a.getMotion())) { check(false, 'applied'); break; } for (let i = 0; i < 12; i++, t++) { drive(A, t); drive(B, t); }
    const a = A.a.getState(), b = B.a.getState(); if (a.tick !== b.tick) check(false, 'same tick'); a.cars.forEach((c, i) => { const d = Math.hypot(...c.body.pos.map((v, j) => v - b.cars[i].body.pos[j])); worst = Math.max(worst, d); sum += d; n++; });
  }
  check(sum / n < 4, `100 ms ahead with the same inputs: ${(sum / n).toFixed(2)} uu off on average, ${worst.toFixed(1)} at worst (${balls} extra balls)`);
}
const A = mk(3), m = A.a.getMotion(); let t0 = performance.now(); for (let i = 0; i < 2000; i++) A.a.setMotion(m); const ms = (performance.now() - t0) / 2000; check(m.length < 4000 && ms < 0.3, `${m.length} bytes for 6 cars and 4 balls, ${ms.toFixed(3)} ms to apply`);
{ const B = mk(0), h = B.a.hash(); check(!B.a.setMotion(m) && !B.a.setMotion(m.slice(0, 50)) && B.a.hash() === h, 'refuses other maps and cut-off packets'); const bad = B.a.getMotion(); new DataView(bad.buffer).setFloat32(32, NaN, true); check(!B.a.setMotion(bad) && B.a.hash() === h, 'and nonsense numbers'); }
console.log(fails ? `MOTION TEST FAILED (${fails})` : 'MOTION TEST PASS'); process.exit(fails ? 1 : 0);

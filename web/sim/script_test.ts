// Lua mode sandbox test: node --experimental-strip-types web/sim/script_test.ts
import { createRequire } from 'node:module';
import { ModeScript, EXAMPLE_SCRIPTS, type ScriptApi } from '../src/script.ts';
const fengari = createRequire(import.meta.url)('fengari');
let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };

function fakeApi(log: string[]): ScriptApi & { ballV: number[]; score: number[] } {
  const o = { ballV: [0, 0, 93, 0, 0, 0], score: [0, 0], t: 0,
    ball() { return o.ballV; }, cars() { return [{ id: 1, team: 0, pos: [0, -2000, 17], vel: [0, 0, 0], boost: 33, onGround: true }]; },
    setBall(v: number[]) { o.ballV = v; log.push(`set_ball ${v.join(',')}`); }, setBoost(id: number, a: number) { log.push(`boost ${id} ${a}`); },
    message(m: string) { log.push(`msg ${m}`); }, addScore(t: number, n: number) { o.score[t] += n; }, reset() { log.push('reset'); }, setCar() {}, respawn() {}, spawnBall(n: string) { log.push(`spawn ${n}`); }, tick() { return o.t; } };
  return o;
}

// examples compile and run
for (const ex of EXAMPLE_SCRIPTS) {
  const log: string[] = []; const api = fakeApi(log);
  const s = new ModeScript(fengari, ex.code, api);
  s.start(); for (let t = 0; t < 200; t++) { api.ballV = [0, 0, t < 100 ? 400 : 50, 0, 0, t === 150 ? 900 : 0]; s.tick(t); }
  s.goal(0);
  check(s.ok, `example "${ex.name}" runs${s.error ? ': ' + s.error : ''} (${log.length} actions)`);
}
// sandbox: no os/io/load/require
{
  const log: string[] = [];
  const s = new ModeScript(fengari, `function on_tick() ol.message(tostring(os) .. tostring(io) .. tostring(load) .. tostring(require) .. tostring(debug)) end`, fakeApi(log));
  s.tick(0);
  check(log[0] === 'msg nilnilnilnilnil', `dangerous globals are gone (${log[0]})`);
}
// runaway loop is stopped
{
  const s = new ModeScript(fengari, `function on_tick() while true do end end`, fakeApi([]));
  const t = performance.now(); s.tick(0);
  check(!s.ok && /too much time/.test(s.error) && performance.now() - t < 2000, `infinite loop stopped (${s.error.slice(0, 60)})`);
}
// syntax errors are reported, not thrown
{
  const s = new ModeScript(fengari, `function on_tick( end`, fakeApi([]));
  check(!s.ok && s.error.length > 0, `syntax error reported (${s.error.slice(0, 50)})`);
}
// deterministic random
{
  const run = () => { const log: string[] = []; const s = new ModeScript(fengari, `function on_tick() ol.message(math.random(1, 1000000) .. " " .. math.random()) end`, fakeApi(log), 42); s.tick(0); s.tick(1); return log.join('|'); };
  const a = run(), b = run();
  check(a === b && a.length > 10, `math.random is seeded (${a.slice(0, 40)}...)`);
}
// scoring API
{
  const api = fakeApi([]); const s = new ModeScript(fengari, `function on_goal(team) ol.add_score(team, 2) end`, api);
  s.goal(1); check(api.score[1] === 2, 'add_score works');
}
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);

// Sandboxed Lua game-mode scripts (fengari, a Lua 5.3 VM in JavaScript).
// Sandbox: only base/string/table/math, no load/require/io/os/debug, a seeded math.random,
// and an instruction budget per call so a runaway loop can't freeze the game. Scripts only see the
// `ol` API below, so they're deterministic: the same inputs give the same game.
//
// Script hooks (all optional):
//   function on_start() end         -- after every kickoff/reset
//   function on_tick(tick) end      -- every 120 Hz tick, before physics
//   function on_goal(team) end      -- team 0 = blue, 1 = orange
//   function on_enter(zone, car_id) end -- a car entered a trigger, checkpoint or finish zone
// API:
//   ol.ball() -> {x,y,z,vx,vy,vz}        ol.set_ball(x,y,z,vx,vy,vz)
//   ol.cars() -> {{id,team,x,y,z,vx,vy,vz,boost,on_ground}, ...}
//   ol.set_boost(car_id, amount)        ol.message(text)
//   ol.set_car(car_id, x,y,z, vx,vy,vz)  ol.respawn(car_id)  -- back to the last checkpoint
//   ol.spawn_ball(name)  -- fire a ball spawner
//   ol.add_score(team, n)               ol.reset()      ol.tick() -> number

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface ScriptApi {
  ball(): number[];                                   // x,y,z,vx,vy,vz
  cars(): { id: number; team: number; pos: number[]; vel: number[]; boost: number; onGround: boolean }[];
  setBall(v: number[]): void;
  setBoost(id: number, amount: number): void;
  setCar(id: number, v: number[]): void;
  respawn(id: number): void;
  spawnBall(name: string): void;
  message(text: string): void;
  addScore(team: number, n: number): void;
  reset(): void;
  tick(): number;
}

const BUDGET = 300_000; // Lua instructions per hook call

export const EXAMPLE_SCRIPTS: { name: string; code: string }[] = [
  { name: 'Keep-up challenge', code: `-- Keep the ball in the air. Touching the floor ends your run.
local best, run, airborne = 0, 0, false
function on_start() run = 0; airborne = false end
function on_tick(t)
  local b = ol.ball()
  if b.z > 200 then airborne = true end
  if airborne then
    run = run + 1
    if b.z < 100 then
      local secs = math.floor(run / 120 * 10) / 10
      if secs > best then best = secs end
      ol.message("Run: " .. secs .. " s   best: " .. best .. " s")
      airborne = false; run = 0
      ol.set_ball(0, 0, 600, 0, 0, 900)
    end
  end
end` },
  { name: 'Boost on touch', code: `-- Every ball touch refills your boost (detected by a sudden change in ball speed).
local last = 0
function on_tick(t)
  local b = ol.ball()
  local v = math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz)
  if v - last > 300 then
    for _, c in ipairs(ol.cars()) do ol.set_boost(c.id, 100) end
    ol.message("Boost refilled!")
  end
  last = v
end` },
  { name: 'Double points late', code: `-- Goals in the last 60 s of a 5-minute window count double.
function on_goal(team)
  local t = ol.tick() % (120 * 300)
  if t > 120 * 240 then
    ol.add_score(team, 1)
    ol.message("Double points!")
  end
end` },
];

export class ModeScript {
  private L: any;
  private f: any;
  error = '';
  private has = { start: false, tick: false, goal: false, enter: false };
  private api: ScriptApi;

  constructor(fengari: any, source: string, api: ScriptApi, seed = 1) {
    this.f = fengari; this.api = api;
    const { lua, lauxlib, lualib, to_luastring } = fengari;
    const L = (this.L = lauxlib.luaL_newstate());
    // Safe libraries only
    for (const [name, open] of [['_G', lualib.luaopen_base], ['string', lualib.luaopen_string], ['table', lualib.luaopen_table], ['math', lualib.luaopen_math]] as const) {
      lauxlib.luaL_requiref(L, to_luastring(name), open, 1); lua.lua_pop(L, 1);
    }
    for (const g of ['dofile', 'loadfile', 'load', 'require', 'collectgarbage', 'print', 'rawset', 'rawget', 'rawequal', 'setmetatable', 'getmetatable']) {
      lua.lua_pushnil(L); lua.lua_setglobal(L, to_luastring(g));
    }
    // Deterministic math.random (xorshift32)
    let state = (seed >>> 0) || 1;
    const rnd = () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state / 4294967296; };
    lua.lua_getglobal(L, to_luastring('math'));
    this.fn('random', (Ls: any) => {
      const n = lua.lua_gettop(Ls), r = rnd();
      if (n === 0) lua.lua_pushnumber(Ls, r);
      else { const lo = n >= 2 ? lauxlib.luaL_checkinteger(Ls, 1) : 1, hi = lauxlib.luaL_checkinteger(Ls, n >= 2 ? 2 : 1); lua.lua_pushinteger(Ls, lo + Math.floor(r * (hi - lo + 1))); }
      return 1;
    });
    this.fn('randomseed', (Ls: any) => { state = (lauxlib.luaL_checkinteger(Ls, 1) >>> 0) || 1; return 0; });
    lua.lua_pop(L, 1);
    // print -> message
    lua.lua_pushjsfunction(L, (Ls: any) => { this.api.message(this.str(Ls, 1)); return 0; }); lua.lua_setglobal(L, to_luastring('print'));
    this.installApi();
    // Load and run the chunk (text only, no bytecode)
    if (lauxlib.luaL_loadbufferx(L, to_luastring(source), null, to_luastring('mode'), to_luastring('t')) !== lua.LUA_OK) {
      this.error = this.popError(); return;
    }
    if (!this.pcall(0)) return;
    for (const k of ['start', 'tick', 'goal', 'enter'] as const) {
      lua.lua_getglobal(L, to_luastring(`on_${k}`)); this.has[k] = lua.lua_isfunction(L, -1); lua.lua_pop(L, 1);
    }
  }

  start() { this.call('start'); }
  tick(t: number) { this.call('tick', t); }
  goal(team: number) { this.call('goal', team); }
  enter(zone: string, car: number) {
    if (this.error || !this.has.enter) return;
    const { lua, to_luastring } = this.f;
    lua.lua_getglobal(this.L, to_luastring('on_enter')); lua.lua_pushstring(this.L, to_luastring(zone)); lua.lua_pushinteger(this.L, car);
    this.pcall(2);
  }
  get ok() { return !this.error; }

  private call(k: 'start' | 'tick' | 'goal', arg?: number) {
    if (this.error || !this.has[k]) return;
    const { lua, to_luastring } = this.f;
    lua.lua_getglobal(this.L, to_luastring(`on_${k}`));
    if (arg !== undefined) lua.lua_pushnumber(this.L, arg);
    this.pcall(arg !== undefined ? 1 : 0);
  }

  private pcall(nargs: number) {
    const { lua, lauxlib } = this.f;
    lua.lua_sethook(this.L, () => lauxlib.luaL_error(this.L, this.f.to_luastring('script used too much time in one tick')), lua.LUA_MASKCOUNT, BUDGET);
    const r = lua.lua_pcall(this.L, nargs, 0, 0);
    lua.lua_sethook(this.L, null, 0, 0);
    if (r !== lua.LUA_OK) { this.error = this.popError(); return false; }
    return true;
  }

  private popError() {
    const { lua } = this.f;
    const msg = lua.lua_tojsstring(this.L, -1) ?? 'error';
    lua.lua_pop(this.L, 1);
    return String(msg);
  }

  private str(L: any, i: number) { return String(this.f.lua.lua_tojsstring(L, i) ?? ''); }

  private fn(name: string, f: (L: any) => number) {
    const { lua, to_luastring } = this.f;
    lua.lua_pushjsfunction(this.L, f); lua.lua_setfield(this.L, -2, to_luastring(name));
  }

  private installApi() {
    const { lua, lauxlib, to_luastring } = this.f;
    const L = this.L, api = this.api;
    const num = (Ls: any, i: number) => lauxlib.luaL_checknumber(Ls, i);
    const setNum = (Ls: any, k: string, v: number) => { lua.lua_pushnumber(Ls, v); lua.lua_setfield(Ls, -2, to_luastring(k)); };
    lua.lua_newtable(L);
    this.fn('ball', (Ls) => {
      const b = api.ball(); lua.lua_createtable(Ls, 0, 6);
      ['x', 'y', 'z', 'vx', 'vy', 'vz'].forEach((k, i) => setNum(Ls, k, b[i]));
      return 1;
    });
    this.fn('cars', (Ls) => {
      const cs = api.cars(); lua.lua_createtable(Ls, cs.length, 0);
      cs.forEach((c, i) => {
        lua.lua_createtable(Ls, 0, 10);
        setNum(Ls, 'id', c.id); setNum(Ls, 'team', c.team); setNum(Ls, 'boost', c.boost);
        ['x', 'y', 'z'].forEach((k, j) => setNum(Ls, k, c.pos[j]));
        ['vx', 'vy', 'vz'].forEach((k, j) => setNum(Ls, k, c.vel[j]));
        lua.lua_pushboolean(Ls, c.onGround); lua.lua_setfield(Ls, -2, to_luastring('on_ground'));
        lua.lua_rawseti(Ls, -2, i + 1);
      });
      return 1;
    });
    this.fn('set_ball', (Ls) => { api.setBall([1, 2, 3, 4, 5, 6].map((i) => (lua.lua_isnoneornil(Ls, i) ? 0 : num(Ls, i)))); return 0; });
    this.fn('set_car', (Ls) => { api.setCar(num(Ls, 1), [2, 3, 4, 5, 6, 7].map((i) => (lua.lua_isnoneornil(Ls, i) ? 0 : num(Ls, i)))); return 0; });
    this.fn('respawn', (Ls) => { api.respawn(num(Ls, 1)); return 0; });
    this.fn('spawn_ball', (Ls) => { api.spawnBall(this.str(Ls, 1).slice(0, 40)); return 0; });
    this.fn('set_boost', (Ls) => { api.setBoost(num(Ls, 1), Math.max(0, Math.min(100, num(Ls, 2)))); return 0; });
    this.fn('message', (Ls) => { api.message(this.str(Ls, 1).slice(0, 200)); return 0; });
    this.fn('add_score', (Ls) => { api.addScore(num(Ls, 1) === 1 ? 1 : 0, Math.max(-10, Math.min(10, Math.trunc(num(Ls, 2))))); return 0; });
    this.fn('reset', () => { api.reset(); return 0; });
    this.fn('tick', (Ls) => { lua.lua_pushnumber(Ls, api.tick()); return 1; });
    lua.lua_setglobal(L, to_luastring('ol'));
  }
}

/** Load fengari once (browser: UMD script from jsdelivr; Node: pass it in). */
let fengariPromise: Promise<unknown> | null = null;
export function loadFengari(): Promise<unknown> {
  const g = globalThis as unknown as { fengari?: unknown };
  if (g.fengari) return Promise.resolve(g.fengari);
  fengariPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/fengari-web@0.1.4/dist/fengari-web.js';
    s.onload = () => (g.fengari ? resolve(g.fengari) : reject(new Error('Lua runtime did not load')));
    s.onerror = () => reject(new Error('Could not load the Lua runtime'));
    document.head.appendChild(s);
  });
  return fengariPromise;
}

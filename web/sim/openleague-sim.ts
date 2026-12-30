// OpenLeague sim: TypeScript bindings for openleague_sim.wasm (see sim/interface/ol_sim.h).
// Works in browsers and Node. No dependencies; erasable TypeScript only (runs under Node's type stripping).

export const TICK_RATE = 120;
export const MAX_CARS = 8;
export const MAX_PADS = 64;

export const Mode = { Soccar: 0, Void: 1 } as const;
export const Team = { Blue: 0, Orange: 1 } as const;
export const Hitbox = { Octane: 0, Dominus: 1, Plank: 2, Breakout: 3, Hybrid: 4, Merc: 5 } as const;
export const EventType = { Goal: 1, Bump: 2, Demo: 3 } as const;

export interface Input {
  throttle?: number; steer?: number; pitch?: number; yaw?: number; roll?: number;
  jump?: boolean; boost?: boolean; handbrake?: boolean;
}

export interface Body {
  pos: [number, number, number];
  vel: [number, number, number];
  angVel: [number, number, number];
  /** forward, right, up basis vectors (9 floats) */
  rot: number[];
}

export interface CarState {
  id: number; team: number;
  onGround: boolean; hasJumped: boolean; hasDoubleJumped: boolean; hasFlipped: boolean;
  isDemoed: boolean; isSupersonic: boolean;
  boost: number;
  body: Body;
}

export interface SimState {
  tick: bigint;
  ball: Body;
  cars: CarState[];
  padActive: boolean[];
  padCooldown: number[];
  /** Extra balls, in the order they were added. Empty on ordinary maps. */
  balls: { active: boolean; body: Body }[];
}

export interface HitboxInfo {
  size: [number, number, number]; offset: [number, number, number];
  frontWheel: { radius: number; suspensionRest: number; offset: [number, number, number] };
  backWheel: { radius: number; suspensionRest: number; offset: [number, number, number] };
}
export interface PadInfo { pos: [number, number, number]; big: boolean; }

export interface SimEvent { type: number; a: number; b: number; tick: bigint; }

/** Physics preset (mirrors ol_config). Get defaults with OpenLeagueSim.defaultConfig(). */
export interface Config {
  mode: number;
  gravityZ: number; carMass: number; ballMass: number; ballRadius: number; ballMaxSpeed: number;
  ballDrag: number; jumpAccel: number; jumpImmediateForce: number; boostAccelGround: number;
  boostAccelAir: number; boostUsedPerSecond: number; carSpawnBoost: number;
  ballHitForceScale: number; bumpForceScale: number;
  unlimitedFlips: boolean; unlimitedDoubleJumps: boolean; demosEnabled: boolean;
  ballRestitution: number; ballFriction: number; ballGravityScale: number;
}

// ---- struct layouts (must match ol_sim.h; verified at load via ol_sizeof_*) ----
const BODY = 72;            // pos[3] vel[3] angVel[3] rot[9] floats
const CAR = 88;             // id u32, 8 flag bytes, boost f32, body
const STATE = 1112;         // tick u64, ball, n_cars, n_pads, cars[8], pad_active[64], pad_cooldown[64]
const STATE_CARS = 88, STATE_PAD_ACTIVE = 792, STATE_PAD_COOLDOWN = 856;
const CONFIG = 76;
const INPUT = 24;
const EVENT = 24;
const CONFIG_FLOATS: (keyof Config)[] = [
  'gravityZ', 'carMass', 'ballMass', 'ballRadius', 'ballMaxSpeed', 'ballDrag', 'jumpAccel',
  'jumpImmediateForce', 'boostAccelGround', 'boostAccelAir', 'boostUsedPerSecond', 'carSpawnBoost',
  'ballHitForceScale', 'bumpForceScale',
];

const CONFIG_BALL: (keyof Config)[] = ['ballRestitution', 'ballFriction', 'ballGravityScale']; // after the flags

interface Exports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  ol_init(): number;
  ol_backend_name(): number;
  ol_api_version(): number;
  ol_config_default(out: number, mode: number): void;
  ol_create(cfg: number): number;
  ol_destroy(sim: number): void;
  ol_add_car(sim: number, hitbox: number, team: number): number;
  ol_remove_car(sim: number, id: number): number;
  ol_set_input(sim: number, id: number, input: number): number;
  ol_step(sim: number, ticks: number): void;
  ol_reset_kickoff(sim: number, seed: number): void;
  ol_get_state(sim: number, out: number): void;
  ol_set_ball(sim: number, body: number): void;
  ol_set_car(sim: number, id: number, car: number): number;
  ol_snapshot(sim: number, buf: number, cap: number): number;
  ol_get_motion(sim: number, buf: number, cap: number): number;
  ol_set_motion(sim: number, buf: number, len: number): number;
  ol_restore(sim: number, buf: number, len: number): number;
  ol_state_hash(sim: number): bigint;
  ol_poll_events(sim: number, out: number, cap: number): number;
  ol_get_hitbox(hitbox: number, out: number): number;
  ol_set_config(sim: number, cfg: number): number;
  ol_get_config(sim: number, out: number): void;
  ol_add_car_custom(sim: number, hitbox: number, team: number): number;
  ol_add_static_mesh(sim: number, tris: number, count: number): number;
  ol_clear_static_meshes(sim: number): number;
  ol_add_mover(sim: number, tris: number, n: number, motion: number): number;
  ol_add_ball(sim: number, cfg: number, start: number): number;
  ol_set_extra_ball(sim: number, i: number, state: number): number;
  ol_get_balls(sim: number, out: number, cap: number): number;
  ol_enable_ball(sim: number, on: number): void;
  ol_begin_edit(sim: number): void;
  ol_end_edit(sim: number): number;
  ol_get_pads(sim: number, out: number, cap: number): number;
  ol_arena_mesh_tri_count(): number;
  ol_arena_mesh_verts(): number;
  ol_alloc(bytes: number): number;
  ol_free(p: number): void;
  ol_sizeof_state(): number;
  ol_sizeof_config(): number;
}

/** Minimal WASI preview1 shim: the sim only needs stdout/stderr for fatal errors. No files, no clock. */
function wasiShim(getMemory: () => WebAssembly.Memory) {
  const ENOSYS = 52, EBADF = 8;
  const decoder = new TextDecoder();
  let line = '';
  const fail = () => ENOSYS;
  return {
    fd_write(fd: number, iovs: number, iovsLen: number, nwritten: number) {
      const view = new DataView(getMemory().buffer);
      let total = 0;
      for (let i = 0; i < iovsLen; i++) {
        const ptr = view.getUint32(iovs + i * 8, true), len = view.getUint32(iovs + i * 8 + 4, true);
        line += decoder.decode(new Uint8Array(getMemory().buffer, ptr, len));
        total += len;
      }
      const parts = line.split('\n');
      line = parts.pop() ?? '';
      for (const p of parts) (fd === 2 ? console.error : console.log)('[openleague-sim]', p);
      view.setUint32(nwritten, total, true);
      return 0;
    },
    proc_exit(code: number) { throw new Error(`openleague-sim exited (${code})`); },
    environ_get: () => 0,
    environ_sizes_get(count: number, size: number) {
      const v = new DataView(getMemory().buffer); v.setUint32(count, 0, true); v.setUint32(size, 0, true); return 0;
    },
    clock_time_get(_id: number, _precision: bigint, out: number) {
      // Deterministic: the sim never needs wall-clock time
      new DataView(getMemory().buffer).setBigUint64(out, 0n, true); return 0;
    },
    fd_close: () => EBADF, fd_fdstat_get: () => EBADF, fd_fdstat_set_flags: () => EBADF,
    fd_filestat_get: () => EBADF, fd_filestat_set_size: () => EBADF, fd_prestat_get: () => EBADF,
    fd_prestat_dir_name: () => EBADF, fd_read: () => EBADF, fd_readdir: () => EBADF, fd_seek: () => EBADF,
    path_create_directory: fail, path_filestat_get: fail, path_filestat_set_times: fail, path_link: fail,
    path_open: fail, path_readlink: fail, path_remove_directory: fail, path_rename: fail,
    path_symlink: fail, path_unlink_file: fail,
  };
}

/** The loaded WASM module. One module can host many simulations (Arenas). */
export class OpenLeagueSim {
  /** Tells builds apart online. Set by the page. */
  build = '';
  readonly x: Exports;
  private scratch: number; // reusable buffer for state/inputs/events

  private constructor(x: Exports) {
    this.x = x;
    x._initialize();
    if (x.ol_init() !== 0) throw new Error('ol_init failed');
    if (x.ol_sizeof_state() !== STATE || x.ol_sizeof_config() !== CONFIG)
      throw new Error(`struct layout mismatch (state ${x.ol_sizeof_state()}, config ${x.ol_sizeof_config()})`);
    this.scratch = x.ol_alloc(Math.max(STATE, EVENT * 64, 64 * (4 + BODY)));
  }

  /** Load from bytes, a Response, or a URL (browser: fetch; Node: pass bytes). */
  static async load(source: BufferSource | Response | string | URL): Promise<OpenLeagueSim> {
    let memory: WebAssembly.Memory | undefined;
    const imports = { wasi_snapshot_preview1: wasiShim(() => memory!) };
    let instance: WebAssembly.Instance;
    if (typeof source === 'string' || source instanceof URL) source = await fetch(source);
    if (typeof Response !== 'undefined' && source instanceof Response) {
      instance = (await WebAssembly.instantiateStreaming(source, imports)).instance;
    } else {
      instance = (await WebAssembly.instantiate(source as BufferSource, imports)).instance;
    }
    const x = instance.exports as unknown as Exports;
    memory = x.memory;
    return new OpenLeagueSim(x);
  }

  get backend(): string { return this.cstr(this.x.ol_backend_name()); }
  get apiVersion(): number { return this.x.ol_api_version(); }

  /** @internal */ readConfig(p: number): Config {
    const v = this.view(p, CONFIG);
    const cfg: Partial<Config> = { mode: v.getUint32(0, true) };
    CONFIG_FLOATS.forEach((k, i) => { (cfg as Record<string, number>)[k] = v.getFloat32(4 + i * 4, true); });
    CONFIG_BALL.forEach((k, i) => { (cfg as Record<string, number>)[k] = v.getFloat32(64 + i * 4, true); });
    cfg.unlimitedFlips = v.getUint8(60) !== 0;
    cfg.unlimitedDoubleJumps = v.getUint8(61) !== 0;
    cfg.demosEnabled = v.getUint8(62) !== 0;
    return cfg as Config;
  }

  /** @internal */ writeConfig(p: number, full: Config) {
    const v = this.view(p, CONFIG);
    v.setUint32(0, full.mode, true);
    CONFIG_FLOATS.forEach((k, i) => v.setFloat32(4 + i * 4, full[k] as number, true));
    CONFIG_BALL.forEach((k, i) => v.setFloat32(64 + i * 4, full[k] as number, true));
    v.setUint8(60, full.unlimitedFlips ? 1 : 0);
    v.setUint8(61, full.unlimitedDoubleJumps ? 1 : 0);
    v.setUint8(62, full.demosEnabled ? 1 : 0);
  }

  defaultConfig(mode: number = Mode.Soccar): Config {
    const p = this.x.ol_alloc(CONFIG);
    this.x.ol_config_default(p, mode);
    const cfg = this.readConfig(p);
    this.x.ol_free(p);
    return cfg;
  }

  createArena(config?: Partial<Config>): Arena {
    const full = { ...this.defaultConfig(config?.mode ?? Mode.Soccar), ...config };
    const p = this.x.ol_alloc(CONFIG);
    this.writeConfig(p, full);
    const sim = this.x.ol_create(p);
    this.x.ol_free(p);
    if (!sim) throw new Error('ol_create failed');
    return new Arena(this, sim);
  }

  /** OpenLeague's generated arena collision as a triangle soup (9 floats per triangle, uu). */
  arenaMesh(): Float32Array {
    const n = this.x.ol_arena_mesh_tri_count();
    return new Float32Array(this.x.memory.buffer, this.x.ol_arena_mesh_verts(), n * 9).slice();
  }

  /** Hitbox and wheel geometry of a hitbox preset (uu, car-local: +X forward, +Y left, +Z up). */
  hitbox(hitbox: number): HitboxInfo {
    const p = this.scratch;
    if (this.x.ol_get_hitbox(hitbox, p) !== 0) throw new Error(`unknown hitbox ${hitbox}`);
    const v = this.view(p, 80), f = (i: number) => v.getFloat32(i * 4, true);
    return {
      size: [f(0), f(1), f(2)], offset: [f(3), f(4), f(5)],
      frontWheel: { radius: f(6), suspensionRest: f(7), offset: [f(8), f(9), f(10)] },
      backWheel: { radius: f(11), suspensionRest: f(12), offset: [f(13), f(14), f(15)] },
    };
  }

  /** @internal */ view(ptr: number, len: number) { return new DataView(this.x.memory.buffer, ptr, len); }
  /** @internal */ get scratchPtr() { return this.scratch; }
  private cstr(ptr: number): string {
    const mem = new Uint8Array(this.x.memory.buffer);
    let end = ptr; while (mem[end]) end++;
    return new TextDecoder().decode(mem.subarray(ptr, end));
  }
}

function readBody(v: DataView, o: number): Body {
  const f = (i: number) => v.getFloat32(o + i * 4, true);
  return {
    pos: [f(0), f(1), f(2)], vel: [f(3), f(4), f(5)], angVel: [f(6), f(7), f(8)],
    rot: [f(9), f(10), f(11), f(12), f(13), f(14), f(15), f(16), f(17)],
  };
}
function writeBody(v: DataView, o: number, b: Body) {
  const vals = [...b.pos, ...b.vel, ...b.angVel, ...b.rot];
  vals.forEach((x, i) => v.setFloat32(o + i * 4, x, true));
}

/** Motion of a moving piece, a pure function of the tick. Periods in ticks (0 = off, otherwise >= 12). */
export interface Motion {
  origin: [number, number, number]; travel: [number, number, number]; axis: [number, number, number];
  travelPeriod: number; travelPhase: number; spinPeriod: number;
}

/** Physics of an extra ball (see ol_ball_config in ol_sim.h). */
export interface BallConfig { radius: number; mass: number; maxSpeed: number; drag: number; restitution: number; friction: number; hitForceScale: number; gravityScale: number; }

/** One simulation instance. Call destroy() when done. */
export class Arena {
  private sim: number;
  private readonly m: OpenLeagueSim;
  constructor(m: OpenLeagueSim, sim: number) { this.m = m; this.sim = sim; }

  addCar(hitbox: number = Hitbox.Octane, team: number = Team.Blue): number {
    const id = this.m.x.ol_add_car(this.sim, hitbox, team);
    if (id < 0) throw new Error('addCar failed (max cars reached?)');
    return id;
  }
  removeCar(id: number) { this.m.x.ol_remove_car(this.sim, id); }

  /** Car with a custom hitbox and wheels (car builder). Sizes 10..400 uu, wheel radius 4..60. */
  addCarCustom(h: HitboxInfo, team: number = Team.Blue): number {
    const p = this.m.x.ol_alloc(64), v = this.m.view(p, 64);
    const f = [...h.size, ...h.offset, h.frontWheel.radius, h.frontWheel.suspensionRest, ...h.frontWheel.offset,
      h.backWheel.radius, h.backWheel.suspensionRest, ...h.backWheel.offset];
    f.forEach((x, i) => v.setFloat32(i * 4, x, true));
    const id = this.m.x.ol_add_car_custom(this.sim, p, team);
    this.m.x.ol_free(p);
    if (id < 0) throw new Error(`addCarCustom failed (${id})`);
    return id;
  }

  /** Change physics live (same mode). Rebuilds the arena deterministically; state is kept. */
  setConfig(cfg: Partial<Config>) {
    const full = { ...this.getConfig(), ...cfg };
    const p = this.m.x.ol_alloc(CONFIG);
    this.m.writeConfig(p, full);
    const r = this.m.x.ol_set_config(this.sim, p);
    this.m.x.ol_free(p);
    if (r !== 0) throw new Error(`setConfig failed (${r})`);
  }
  getConfig(): Config {
    const p = this.m.x.ol_alloc(CONFIG);
    this.m.x.ol_get_config(this.sim, p);
    const c = this.m.readConfig(p);
    this.m.x.ol_free(p);
    return c;
  }

  /** Add a static collision piece (triangle soup in uu, 9 floats per triangle). */
  addStaticMesh(tris: Float32Array) {
    const n = Math.floor(tris.length / 9);
    const p = this.m.x.ol_alloc(n * 36);
    new Float32Array(this.m.x.memory.buffer, p, n * 9).set(tris.subarray(0, n * 9));
    const r = this.m.x.ol_add_static_mesh(this.sim, p, n);
    this.m.x.ol_free(p);
    if (r !== 0) throw new Error(`addStaticMesh failed (${r})`);
  }
  /** Add a moving piece: triangles relative to motion.origin (see ol_motion in ol_sim.h). */
  addMover(tris: Float32Array, m: Motion) {
    const n = Math.floor(tris.length / 9), x = this.m.x;
    const p = x.ol_alloc(n * 36 + 48);
    new Float32Array(x.memory.buffer, p + 48, n * 9).set(tris.subarray(0, n * 9));
    const v = this.m.view(p, 48);
    [...m.origin, ...m.travel, ...m.axis].forEach((f, i) => v.setFloat32(i * 4, f, true));
    v.setUint32(36, m.travelPeriod, true); v.setUint32(40, m.travelPhase, true); v.setInt32(44, m.spinPeriod, true);
    const r = x.ol_add_mover(this.sim, p + 48, n, p);
    x.ol_free(p);
    if (r !== 0) throw new Error(`addMover failed (${r})`);
  }
  private nBalls = 0;
  /** Add an extra ball to the pool. Do this while setting up the map; switch balls on and off with setExtraBall. */
  addBall(c: BallConfig, active: boolean, body: Body): number {
    const p = this.m.x.ol_alloc(32 + 4 + BODY), v = this.m.view(p, 36 + BODY);
    [c.radius, c.mass, c.maxSpeed, c.drag, c.restitution, c.friction, c.hitForceScale, c.gravityScale].forEach((f, i) => v.setFloat32(i * 4, f, true));
    v.setUint32(32, active ? 1 : 0, true); writeBody(v, 36, body);
    const r = this.m.x.ol_add_ball(this.sim, p, p + 32); this.m.x.ol_free(p);
    if (r < 0) throw new Error(`addBall failed (${r})`);
    return this.nBalls++;
  }
  setExtraBall(i: number, active: boolean, body?: Body) {
    const p = this.m.scratchPtr, v = this.m.view(p, 4 + BODY);
    v.setUint32(0, active ? 1 : 0, true); if (body) writeBody(v, 4, body);
    if (this.m.x.ol_set_extra_ball(this.sim, i, p) !== 0) throw new Error(`no extra ball ${i}`);
  }
  /** Take the main ball out of play, or bring it back. */
  enableBall(on: boolean) { this.m.x.ol_enable_ball(this.sim, on ? 1 : 0); }
  /** Run several creative edits with a single arena rebuild at the end. */
  edit(f: () => void) {
    this.m.x.ol_begin_edit(this.sim);
    try { f(); } finally { if (this.m.x.ol_end_edit(this.sim) !== 0) throw new Error('arena edit failed'); }
  }
  clearStaticMeshes() { this.m.x.ol_clear_static_meshes(this.sim); }
  resetKickoff(seed = 0) { this.m.x.ol_reset_kickoff(this.sim, seed); }

  setInput(carId: number, input: Input) {
    const p = this.m.scratchPtr, v = this.m.view(p, INPUT);
    v.setFloat32(0, input.throttle ?? 0, true); v.setFloat32(4, input.steer ?? 0, true);
    v.setFloat32(8, input.pitch ?? 0, true); v.setFloat32(12, input.yaw ?? 0, true);
    v.setFloat32(16, input.roll ?? 0, true);
    v.setUint8(20, input.jump ? 1 : 0); v.setUint8(21, input.boost ? 1 : 0);
    v.setUint8(22, input.handbrake ? 1 : 0); v.setUint8(23, 0);
    this.m.x.ol_set_input(this.sim, carId, p);
  }
  /** Set input from raw 24-byte ol_input records (replays). */
  setInputRaw(carId: number, bytes: Uint8Array) {
    new Uint8Array(this.m.x.memory.buffer, this.m.scratchPtr, INPUT).set(bytes.subarray(0, INPUT));
    this.m.x.ol_set_input(this.sim, carId, this.m.scratchPtr);
  }

  step(ticks = 1) { this.m.x.ol_step(this.sim, ticks); }

  getState(): SimState {
    const p = this.m.scratchPtr;
    this.m.x.ol_get_state(this.sim, p);
    const v = this.m.view(p, STATE);
    const nCars = v.getUint32(80, true), nPads = v.getUint32(84, true);
    const cars: CarState[] = [];
    for (let i = 0; i < nCars; i++) {
      const o = STATE_CARS + i * CAR;
      cars.push({
        id: v.getUint32(o, true), team: v.getUint8(o + 4),
        onGround: !!v.getUint8(o + 5), hasJumped: !!v.getUint8(o + 6), hasDoubleJumped: !!v.getUint8(o + 7),
        hasFlipped: !!v.getUint8(o + 8), isDemoed: !!v.getUint8(o + 9), isSupersonic: !!v.getUint8(o + 10),
        boost: v.getFloat32(o + 12, true), body: readBody(v, o + 16),
      });
    }
    const padActive: boolean[] = [], padCooldown: number[] = [];
    for (let i = 0; i < nPads; i++) {
      padActive.push(!!v.getUint8(STATE_PAD_ACTIVE + i));
      padCooldown.push(v.getFloat32(STATE_PAD_COOLDOWN + i * 4, true));
    }
    const out: SimState = { tick: v.getBigUint64(0, true), ball: readBody(v, 8), cars, padActive, padCooldown, balls: [] };
    if (this.nBalls) {
      const n = this.m.x.ol_get_balls(this.sim, p, 64), b = this.m.view(p, 64 * (4 + BODY));
      for (let i = 0; i < n; i++) out.balls.push({ active: b.getUint32(i * (4 + BODY), true) !== 0, body: readBody(b, i * (4 + BODY) + 4) });
    }
    return out;
  }

  setBall(body: Body) {
    const p = this.m.scratchPtr; writeBody(this.m.view(p, BODY), 0, body);
    this.m.x.ol_set_ball(this.sim, p);
  }
  setCar(car: CarState) {
    const p = this.m.scratchPtr, v = this.m.view(p, CAR);
    v.setUint32(0, car.id, true); v.setUint8(4, car.team);
    v.setUint8(5, +car.onGround); v.setUint8(6, +car.hasJumped); v.setUint8(7, +car.hasDoubleJumped);
    v.setUint8(8, +car.hasFlipped); v.setUint8(9, +car.isDemoed); v.setUint8(10, +car.isSupersonic);
    v.setFloat32(12, car.boost, true); writeBody(v, 16, car.body);
    this.m.x.ol_set_car(this.sim, car.id, p);
  }

  /** Boost pad positions, same order as SimState.padActive. */
  pads(): PadInfo[] {
    const p = this.m.scratchPtr, n = Math.min(this.m.x.ol_get_pads(this.sim, p, 64), 64);
    const v = this.m.view(p, 16 * 64), out: PadInfo[] = [];
    for (let i = 0; i < n; i++) out.push({ pos: [v.getFloat32(i * 16, true), v.getFloat32(i * 16 + 4, true), v.getFloat32(i * 16 + 8, true)], big: v.getUint32(i * 16 + 12, true) !== 0 });
    return out;
  }

  /** Bit-exact snapshot (same build only). Use for rollback and replay scrubbing. */
  snapshot(): Uint8Array {
    const n = this.m.x.ol_snapshot(this.sim, 0, 0);
    const p = this.m.x.ol_alloc(n);
    this.m.x.ol_snapshot(this.sim, p, n);
    const out = new Uint8Array(this.m.x.memory.buffer, p, n).slice();
    this.m.x.ol_free(p);
    return out;
  }
  restore(snap: Uint8Array) {
    const p = this.m.x.ol_alloc(snap.length);
    new Uint8Array(this.m.x.memory.buffer, p, snap.length).set(snap);
    const r = this.m.x.ol_restore(this.sim, p, snap.length);
    this.m.x.ol_free(p);
    if (r !== 0) throw new Error(`restore failed (${r})`);
  }

  /** Only what moves, for online play: small, and applying it doesn't rebuild the arena. */
  getMotion(): Uint8Array {
    const n = this.m.x.ol_get_motion(this.sim, 0, 0), p = this.m.x.ol_alloc(n); this.m.x.ol_get_motion(this.sim, p, n);
    const out = new Uint8Array(this.m.x.memory.buffer, p, n).slice(); this.m.x.ol_free(p); return out;
  }
  /** False when it's from another build, or the cars or balls differ; nothing changes then. */
  setMotion(b: Uint8Array): boolean {
    const p = this.m.x.ol_alloc(b.length); new Uint8Array(this.m.x.memory.buffer, p, b.length).set(b);
    const r = this.m.x.ol_set_motion(this.sim, p, b.length); this.m.x.ol_free(p); return r === 0;
  }

  /** Platform-independent hash of the observable state (same value native and WASM). */
  hash(): bigint { return BigInt.asUintN(64, this.m.x.ol_state_hash(this.sim)); }

  pollEvents(): SimEvent[] {
    const p = this.m.scratchPtr, n = this.m.x.ol_poll_events(this.sim, p, 64);
    const v = this.m.view(p, EVENT * 64), out: SimEvent[] = [];
    for (let i = 0; i < n; i++) {
      const o = i * EVENT;
      out.push({ type: v.getUint32(o, true), a: v.getUint32(o + 4, true), b: v.getUint32(o + 8, true), tick: v.getBigUint64(o + 16, true) });
    }
    return out;
  }

  destroy() { if (this.sim) { this.m.x.ol_destroy(this.sim); this.sim = 0; } }
}

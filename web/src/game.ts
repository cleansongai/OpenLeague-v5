// The 120 Hz fixed-step loop. Freeplay and matches (1v1-3v3 with bots), rewind (snapshots + recorded
// inputs), ball prediction, creative-mode physics/pieces/custom car and Lua game modes.
import { Team, EventType, TICK_RATE } from '../sim/openleague-sim.ts';
import type { OpenLeagueSim, Arena, SimState, Input, HitboxInfo } from '../sim/openleague-sim.ts';
import { Controls, toSimInput, applyBindings, type Actions } from './input.ts';
import { ChaseCamera, toThree } from './camera.ts';
import { World, resolveStyle, type ResolvedStyle } from './render.ts';
import { Menu, type Change } from './menu.ts';
import { saveSettings, hitboxOf, BODIES, DEFAULT_SETTINGS, type Settings, type CarStyle } from './settings.ts';
import { Hud } from './hud.ts';
import { Bot, predictBall, type BallPath } from './bots.ts';
import { pieceTriangles } from './pieces.ts';
import { ModeScript, loadFengari, type ScriptApi } from './script.ts';

const DT = 1 / TICK_RATE;
const KEYFRAME_EVERY = TICK_RATE;      // snapshot once a second
const HISTORY_SECONDS = 30;            // rewind window
const PATH_EVERY = 6;                  // ball prediction refresh (20 Hz)
const COUNTDOWN_TICKS = 3 * TICK_RATE; // kickoff countdown in matches
const GOAL_PAUSE = 2.5;                // seconds of celebration before the next kickoff

interface Frame { inputs: Map<number, Input>; }
interface CarMeta { hitbox: HitboxInfo; style: CarStyle; team: number; bot: Bot | null; model: string | null; }

export class Game {
  private arena!: Arena;
  private predictor!: Arena;
  private playerId = 0;
  private cars = new Map<number, CarMeta>();
  private prev!: SimState;
  private cur!: SimState;
  private path: BallPath | null = null;
  private acc = 0;
  private last = 0;
  private time = 0;
  private kickoffSeed = 1;
  private score = [0, 0];
  private goalResetAt = -1;
  private boostPrev = new Map<number, number>();
  private boosting = new Map<number, boolean>();
  // match state
  private countdown = 0;
  private clock = 0;            // ticks left in regulation
  private overtime = false;
  private overtimeTicks = 0;
  private finished = false;
  // rewind
  private startTick = 0;
  private keyframes = new Map<number, Uint8Array>();
  private frames: Frame[] = [];
  private paused = false;
  private scrubTick = 0;
  // scripting
  private script: ModeScript | null = null;
  private scriptLoading = false;
  private cam = new ChaseCamera();
  private controls: Controls;
  private world: World;
  private hud: Hud;
  settings: Settings;
  private menu: Menu;

  constructor(private sim: OpenLeagueSim, private canvas: HTMLCanvasElement, hudRoot: HTMLElement, menuRoot: HTMLElement, settings: Settings) {
    this.settings = settings;
    applyBindings(settings.keys);
    this.controls = new Controls(canvas);
    this.menu = new Menu(menuRoot, sim, settings, this.controls, (what) => this.onSettings(what));
    addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && !e.repeat) { e.preventDefault(); this.menu.toggle(); if (!this.menu.open) this.canvas.focus(); }
    });
    (hudRoot.querySelector('#menu-btn') as HTMLButtonElement | null)?.addEventListener('click', () => this.menu.toggle(true));
    this.hud = new Hud(hudRoot);
    this.predictor = sim.createArena();
    this.newArena();
    this.world = new World(canvas, sim.arenaMesh(), this.arena.pads(), this.arena.getConfig().ballRadius,
      (_team, id) => this.cars.get(id)?.hitbox ?? sim.hitbox(0),
      (team, id) => this.styleOf(team, id),
      (id) => this.cars.get(id)?.model ?? null);
    this.world.setPieces(this.settings.creative.pieces.map(pieceTriangles));
    this.cam.ballCam = this.settings.ballCam;
    this.cam.settings = this.settings.camera;
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(canvas);
    this.resize();
    this.loadScript();
  }

  private styleOf(team: number, id: number): ResolvedStyle {
    const m = this.cars.get(id);
    return resolveStyle(m?.style ?? DEFAULT_SETTINGS.car, team);
  }

  // ---------------- arena setup ----------------
  private physics() {
    const c = this.settings.creative.physics;
    // Freeplay's unlimited boost is a convenience on top of whatever physics the creative mod sets
    return this.settings.mode === 'freeplay' && this.settings.unlimitedBoost ? { ...c, boostUsedPerSecond: 0 } : { ...c };
  }

  private playerHitbox(): HitboxInfo {
    const c = this.settings.creative.car;
    if (!c.enabled) return this.sim.hitbox(hitboxOf(this.settings.car.body));
    const base = this.sim.hitbox(c.base);
    // Scale wheel positions with the custom hitbox so the wheels stay at the corners
    const sx = c.size[0] / base.size[0], sy = c.size[1] / base.size[1];
    return {
      size: [...c.size], offset: [base.offset[0] * sx, 0, c.offsetZ],
      frontWheel: { ...base.frontWheel, radius: c.frontRadius, offset: [base.frontWheel.offset[0] * sx, base.frontWheel.offset[1] * sy, base.frontWheel.offset[2]] },
      backWheel: { ...base.backWheel, radius: c.backRadius, offset: [base.backWheel.offset[0] * sx, base.backWheel.offset[1] * sy, base.backWheel.offset[2]] },
    };
  }

  private newArena() {
    this.arena?.destroy();
    this.cars.clear();
    const s = this.settings;
    this.arena = this.sim.createArena(this.physics());
    for (const p of s.creative.pieces) this.arena.addStaticMesh(pieceTriangles(p));
    // the predictor sees the same physics and pieces, so the prediction line bends off them correctly
    this.predictor.destroy();
    this.predictor = this.sim.createArena(this.physics());
    for (const p of s.creative.pieces) this.predictor.addStaticMesh(pieceTriangles(p));

    const custom = s.creative.car.enabled;
    const hb = this.playerHitbox();
    this.playerId = custom ? this.arena.addCarCustom(hb, Team.Blue) : this.arena.addCar(hitboxOf(s.car.body), Team.Blue);
    this.cars.set(this.playerId, { hitbox: hb, style: s.car, team: 0, bot: null, model: custom ? s.creative.car.model : null });

    const addBot = (team: number, n: number) => {
      const body = BODIES[(n * 2 + team + 1) % BODIES.length];
      const id = this.arena.addCar(body.hitbox, team);
      const style: CarStyle = { ...DEFAULT_SETTINGS.car, body: body.id, shade: n % 4, accent: (n + team * 2) % 6, rims: n % 4, flame: team ? 0 : 1 };
      this.cars.set(id, { hitbox: this.sim.hitbox(body.hitbox), style, team, bot: new Bot(id, team, s.difficulty, n + 1), model: null });
    };
    if (s.mode === 'match') {
      for (let i = 1; i < s.teamSize; i++) addBot(0, i);
      for (let i = 0; i < s.teamSize; i++) addBot(1, i);
      this.score = [0, 0];
      this.clock = s.matchMinutes * 60 * TICK_RATE;
      this.overtime = false; this.overtimeTicks = 0; this.finished = false;
    } else if (s.bot) addBot(1, 0);
    this.world?.setBallRadius(this.arena.getConfig().ballRadius);
    this.world?.setPieces(s.creative.pieces.map(pieceTriangles));
    this.kickoff();
  }

  private kickoff() {
    this.hud.hideBanner();
    this.arena.resetKickoff(this.kickoffSeed++);
    this.goalResetAt = -1;
    this.countdown = this.settings.mode === 'match' ? COUNTDOWN_TICKS : 0;
    for (const m of this.cars.values()) m.bot?.reset();
    this.path = null;
    this.resetHistory();
    this.cam.snap();
    this.script?.start();
  }

  private resetHistory() {
    this.cur = this.arena.getState();
    this.prev = this.cur;
    this.startTick = Number(this.cur.tick);
    this.keyframes.clear();
    this.frames = [];
    this.keyframes.set(this.startTick, this.arena.snapshot());
    this.paused = false;
  }

  private resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.world?.resize(w, h);
    this.cam.resize(w, h);
  }

  start() {
    const loop = (now: number) => {
      const dt = this.last ? Math.min((now - this.last) / 1000, 0.1) : 0;
      this.last = now;
      this.frame(dt);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  getSaved(): Settings { return this.settings; }

  private onSettings(what: Change) {
    const s = this.settings;
    if (what === 'car' || what === 'match' || what === 'arena' || what === 'creative-car') this.newArena();
    if (what === 'camera') { this.cam.settings = s.camera; this.resize(); }
    if (what === 'keys') applyBindings(s.keys);
    if (what === 'physics') {
      // live: keeps cars and ball where they are
      this.arena.setConfig({ ...this.sim.defaultConfig(), ...this.physics() });
      this.predictor.setConfig({ ...this.sim.defaultConfig(), ...this.physics() });
      this.world.setBallRadius(this.arena.getConfig().ballRadius);
      this.resetHistory();
    }
    if (what === 'script') this.loadScript();
    if (what === 'mod') { this.newArena(); this.loadScript(); }
    if (what === 'game') {
      this.cam.ballCam = s.ballCam;
      if (!s.prediction) this.world.setPrediction(null);
      this.newArena();
    }
    saveSettings(s);
  }

  // ---------------- per frame ----------------
  private frame(dt: number) {
    this.time += dt;
    const a = this.controls.read();
    this.handleButtons(a);

    if (this.menu.open || this.finished) {
      // frozen
    } else if (this.paused) {
      const step = Math.max(1, Math.round(dt * TICK_RATE * 2)); // scrub at 2x speed while held
      if (a.scrubBack) this.scrubTo(this.scrubTick - step);
      if (a.scrubFwd) this.scrubTo(this.scrubTick + step);
    } else {
      this.acc += dt;
      while (this.acc >= DT && !this.finished) { this.tick(a); this.acc -= DT; }
    }
    const alpha = this.paused ? 1 : this.acc / DT;
    this.render(dt, alpha);
  }

  private handleButtons(a: Actions) {
    const s = this.settings;
    if (a.ballCamToggle) { this.cam.ballCam = !this.cam.ballCam; s.ballCam = this.cam.ballCam; saveSettings(s); this.hud.toast(this.cam.ballCam ? 'Ball cam' : 'Car cam'); }
    if (a.help) this.hud.toggleHelp();
    if (a.reset && this.finished) { this.newArena(); this.hud.toast('Rematch'); return; }
    if (a.reset || a.kickoff) { if (s.mode === 'match' && a.reset) { this.newArena(); this.hud.toast('New match'); } else { this.kickoff(); this.hud.toast(a.reset ? 'Reset' : 'Kickoff'); } }
    if (a.pop && s.mode === 'freeplay') this.popBall();
    if (a.prediction) { s.prediction = !s.prediction; saveSettings(s); if (!s.prediction) this.world.setPrediction(null); this.hud.toast(`Ball prediction ${s.prediction ? 'on' : 'off'}`); }
    if (a.bot && s.mode === 'freeplay') { s.bot = !s.bot; saveSettings(s); this.newArena(); this.hud.toast(s.bot ? 'Bot opponent on' : 'Bot opponent off'); }
    if (a.unlimited && s.mode === 'freeplay') { s.unlimitedBoost = !s.unlimitedBoost; saveSettings(s); this.newArena(); this.hud.toast(`Unlimited boost ${s.unlimitedBoost ? 'on' : 'off'}`); }
    if (a.pause) this.togglePause();
  }

  // ---------------- simulation ----------------
  private tick(a: Actions) {
    if (!this.path || Number(this.cur.tick) % PATH_EVERY === 0) {
      this.path = predictBall(this.predictor, this.cur.ball);
      if (this.settings.prediction) this.world.setPrediction(this.path.pos.flat());
    }
    const inputs = new Map<number, Input>();
    const frozen = this.countdown > 0;
    inputs.set(this.playerId, frozen ? {} : toSimInput(a));
    for (const [id, m] of this.cars) if (m.bot) inputs.set(id, frozen ? {} : m.bot.act(this.cur, this.path));
    if (this.script && !this.paused) this.script.tick(Number(this.cur.tick));
    this.applyAndStep(inputs);
    this.frames.push({ inputs });
    const tick = Number(this.cur.tick);
    if ((tick - this.startTick) % KEYFRAME_EVERY === 0) this.keyframes.set(tick, this.arena.snapshot());
    this.trimHistory();

    if (this.countdown > 0) this.countdown--;
    else if (this.settings.mode === 'match' && this.goalResetAt < 0) {
      if (this.overtime) this.overtimeTicks++;
      else if (--this.clock <= 0) {
        this.clock = 0;
        if (this.score[0] === this.score[1]) { this.overtime = true; this.hud.toast('Overtime! Next goal wins', 2500); }
        else this.endMatch();
      }
    }

    for (const e of this.arena.pollEvents()) {
      if (e.type === EventType.Goal && this.goalResetAt < 0) {
        this.score[e.a]++;
        this.script?.goal(e.a);
        this.hud.goal(e.a, this.score);
        this.goalResetAt = this.time + GOAL_PAUSE;
        if (this.overtime) this.endMatch();
      }
      if (e.type === EventType.Demo) this.hud.toast(e.b === this.playerId ? 'Demolished!' : 'Demolition!');
    }
    if (this.goalResetAt > 0 && this.time >= this.goalResetAt && !this.finished) this.kickoff();
  }

  private endMatch() {
    this.finished = true;
    const won = this.score[0] > this.score[1];
    this.hud.banner(`${won ? 'Victory' : 'Defeat'}  ${this.score[0]} – ${this.score[1]}`, 'Press R for a rematch, Esc for settings');
  }

  private applyAndStep(inputs: Map<number, Input>) {
    for (const [id, inp] of inputs) this.arena.setInput(id, inp);
    this.arena.step(1);
    this.prev = this.cur;
    this.cur = this.arena.getState();
    const unlimited = (this.arena.getConfig().boostUsedPerSecond ?? 1) === 0;
    for (const c of this.cur.cars) {
      const before = this.boostPrev.get(c.id) ?? c.boost;
      const pressed = inputs.get(c.id)?.boost ?? false;
      this.boosting.set(c.id, pressed && (c.boost < before || (unlimited && c.boost > 0)));
      this.boostPrev.set(c.id, c.boost);
    }
  }

  private trimHistory() {
    const maxFrames = HISTORY_SECONDS * TICK_RATE;
    if (this.frames.length <= maxFrames + KEYFRAME_EVERY) return;
    const drop = this.frames.length - maxFrames;
    const aligned = this.startTick + Math.ceil(drop / KEYFRAME_EVERY) * KEYFRAME_EVERY; // must be a keyframe
    this.frames.splice(0, aligned - this.startTick);
    for (const k of this.keyframes.keys()) if (k < aligned) this.keyframes.delete(k);
    this.startTick = aligned;
  }

  // ---------------- rewind ----------------
  private togglePause() {
    if (this.script && !this.paused) { this.hud.toast('Rewind is off while a game-mode script runs'); return; }
    if (!this.paused) {
      this.paused = true;
      this.scrubTick = Number(this.cur.tick);
      this.hud.toast('Paused: hold [ or ] to rewind, P to play from here');
    } else {
      // Take over from the scrubbed moment: drop the future
      const keep = this.scrubTick - this.startTick;
      this.frames.length = Math.max(0, keep);
      for (const k of this.keyframes.keys()) if (k > this.scrubTick) this.keyframes.delete(k);
      for (const m of this.cars.values()) m.bot?.reset();
      this.path = null;
      this.paused = false;
      this.acc = 0;
      this.goalResetAt = -1;
      this.hud.toast('Play');
    }
  }

  private scrubTo(target: number) {
    const end = this.startTick + this.frames.length;
    target = Math.max(this.startTick, Math.min(end, target));
    if (target === this.scrubTick) return;
    // Restore the nearest keyframe at or before target, then replay recorded inputs
    let key = this.startTick;
    for (const k of this.keyframes.keys()) if (k <= target && k > key) key = k;
    const curTick = Number(this.cur.tick);
    if (!(curTick <= target && curTick >= key)) this.arena.restore(this.keyframes.get(key)!);
    let t = Number(this.arena.getState().tick);
    while (t < target) {
      const f = this.frames[t - this.startTick];
      for (const [id, inp] of f.inputs) this.arena.setInput(id, inp);
      this.arena.step(1); t++;
    }
    this.arena.pollEvents(); // events were already handled live
    this.cur = this.arena.getState();
    this.prev = this.cur;
    this.scrubTick = target;
    if (this.settings.prediction) { this.path = predictBall(this.predictor, this.cur.ball); this.world.setPrediction(this.path.pos.flat()); }
  }

  // ---------------- game-mode scripts ----------------
  private async loadScript() {
    const c = this.settings.creative;
    this.script = null;
    this.hud.setScriptStatus('');
    if (!c.scriptOn || !c.script.trim() || this.scriptLoading) return;
    this.scriptLoading = true;
    try {
      const fengari = await loadFengari();
      const api: ScriptApi = {
        ball: () => [...this.cur.ball.pos, ...this.cur.ball.vel],
        cars: () => this.cur.cars.map((x) => ({ id: x.id, team: x.team, pos: [...x.body.pos], vel: [...x.body.vel], boost: x.boost, onGround: x.onGround })),
        setBall: (v) => { this.arena.setBall({ ...this.cur.ball, pos: [v[0], v[1], Math.max(v[2], 93)], vel: [v[3], v[4], v[5] || 0.01], angVel: [0, 0, 0] }); this.cur = this.arena.getState(); this.path = null; },
        setBoost: (id, amount) => { const car = this.cur.cars.find((x) => x.id === id); if (car) { this.arena.setCar({ ...car, boost: amount }); this.cur = this.arena.getState(); } },
        message: (t) => this.hud.toast(t, 2200),
        addScore: (team, n) => { this.score[team] = Math.max(0, this.score[team] + n); },
        reset: () => { this.goalResetAt = this.time; },
        tick: () => Number(this.cur.tick),
      };
      const s = new ModeScript(fengari, c.script, api, this.kickoffSeed);
      if (!s.ok) { this.hud.setScriptStatus(`Script error: ${s.error}`); return; }
      this.script = s;
      this.paused = false;
      s.start();
      this.hud.setScriptStatus(`Mode: ${c.name}`);
    } catch (e) {
      this.hud.setScriptStatus(`Script unavailable: ${(e as Error).message}`);
    } finally {
      this.scriptLoading = false;
    }
  }

  // ---------------- extras ----------------
  private popBall() {
    const car = this.cur.cars.find((c) => c.id === this.playerId);
    if (!car) return;
    const [x, y] = car.body.pos, f = car.body.rot;
    const ball = { ...this.cur.ball, pos: [x + f[0] * 900, y + f[1] * 900, 300] as [number, number, number],
      vel: [-f[0] * 350, -f[1] * 350, 1250] as [number, number, number], angVel: [0, 0, 0] as [number, number, number] };
    this.arena.setBall(ball);
    this.path = null;
    this.resetHistory();
    this.hud.toast('Ball popped');
  }

  // ---------------- draw ----------------
  private render(dt: number, alpha: number) {
    if (this.script && !this.script.ok) { this.hud.setScriptStatus(`Script stopped: ${this.script.error}`); this.script = null; }
    this.world.draw(this.prev, this.cur, alpha, this.boosting, dt, this.time);
    const me = this.cur.cars.find((c) => c.id === this.playerId);
    if (me) {
      const b = me.body;
      const pc = this.prev.cars.find((c) => c.id === this.playerId) ?? me;
      const t = alpha;
      const car = toThree(pc.body.pos[0] + (b.pos[0] - pc.body.pos[0]) * t, pc.body.pos[1] + (b.pos[1] - pc.body.pos[1]) * t, pc.body.pos[2] + (b.pos[2] - pc.body.pos[2]) * t);
      const ball = toThree(...this.cur.ball.pos);
      this.cam.update(dt, car, toThree(b.rot[0], b.rot[1], b.rot[2]), toThree(...b.vel), ball);
      const s = this.settings;
      const unlimited = (this.arena.getConfig().boostUsedPerSecond ?? 1) === 0;
      this.hud.update({
        boost: me.boost, speed: Math.hypot(...b.vel), supersonic: me.isSupersonic, unlimited,
        score: this.score, paused: this.paused,
        timeline: this.paused ? { pos: this.scrubTick - this.startTick, len: this.frames.length } : null,
        ballCam: this.cam.ballCam, gamepad: this.controls.gamepadName,
        clock: s.mode === 'match' ? (this.overtime ? `+${fmt(this.overtimeTicks)}` : fmt(this.clock)) : '',
        countdown: this.countdown > 0 ? Math.ceil(this.countdown / TICK_RATE) : 0,
        mode: s.mode === 'match' ? `${s.teamSize}v${s.teamSize} · ${s.difficulty === 'allstar' ? 'All-Star' : s.difficulty[0].toUpperCase() + s.difficulty.slice(1)} bots` : 'Freeplay',
      });
    }
    this.world.render(this.cam.cam);
  }
}

const fmt = (ticks: number) => {
  const s = Math.ceil(ticks / TICK_RATE);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

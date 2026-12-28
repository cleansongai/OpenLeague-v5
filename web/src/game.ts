// Freeplay: the 120 Hz fixed-step loop, rewind (snapshots + recorded inputs), ball prediction, an optional
// ball-chasing bot, goals and resets. Rendering and input live in their own modules.
import { Team, EventType, TICK_RATE } from '../sim/openleague-sim.ts';
import type { OpenLeagueSim, Arena, SimState, Input } from '../sim/openleague-sim.ts';
import { Controls, toSimInput, applyBindings, type Actions } from './input.ts';
import { ChaseCamera, toThree } from './camera.ts';
import { World, resolveStyle } from './render.ts';
import { Menu, type Change } from './menu.ts';
import { saveSettings, hitboxOf, DEFAULT_SETTINGS, type Settings } from './settings.ts';
import { Hud } from './hud.ts';

const DT = 1 / TICK_RATE;
const KEYFRAME_EVERY = TICK_RATE;      // snapshot once a second
const HISTORY_SECONDS = 30;            // rewind window
const PREDICT_TICKS = TICK_RATE * 3;   // 3 s of ball prediction
const PREDICT_EVERY = 6;               // recompute 20x a second

interface Frame { inputs: Map<number, Input>; }


export class Game {
  private arena!: Arena;
  private arenaHitbox = 0;
  private arenaUnlimited = true;
  private predictor!: Arena;
  private playerId = 0;
  private botId = 0;
  private prev!: SimState;
  private cur!: SimState;
  private acc = 0;
  private last = 0;
  private time = 0;
  private kickoffSeed = 1;
  private score = [0, 0];
  private goalResetAt = -1;
  private boostPrev = new Map<number, number>();
  private boosting = new Map<number, boolean>();
  // rewind
  private startTick = 0;
  private keyframes = new Map<number, Uint8Array>();
  private frames: Frame[] = [];
  private paused = false;
  private scrubTick = 0;
  private predictCountdown = 0;
  private cam = new ChaseCamera();
  private controls: Controls;
  private world: World;
  private hud: Hud;
  private ballRadius: number;
  settings: Settings;
  private menu: Menu;
  private botBody = hitboxOf('lancer');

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
    this.ballRadius = sim.defaultConfig().ballRadius;
    this.newArena();
    this.world = new World(canvas, sim.arenaMesh(), this.arena.pads(), this.ballRadius,
      (_team, id) => sim.hitbox(id === this.botId ? this.botBody : hitboxOf(this.settings.car.body)),
      (team, id) => resolveStyle(id === this.botId ? { ...DEFAULT_SETTINGS.car, body: 'lancer' } : this.settings.car, team));
    this.cam.ballCam = this.settings.ballCam;
    this.cam.settings = this.settings.camera;
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(canvas);
    this.resize();
  }

  private newArena() {
    this.arena?.destroy();
    const cfg = this.settings.unlimitedBoost ? { boostUsedPerSecond: 0 } : {};
    this.arenaUnlimited = this.settings.unlimitedBoost;
    this.arena = this.sim.createArena(cfg);
    this.playerId = this.arena.addCar(hitboxOf(this.settings.car.body), Team.Blue);
    this.botId = this.settings.bot ? this.arena.addCar(this.botBody, Team.Orange) : 0;
    this.arenaHitbox = hitboxOf(this.settings.car.body);
    if (!this.predictor) this.predictor = this.sim.createArena(); // ball-only arena for prediction
    this.kickoff();
  }

  private kickoff() {
    this.arena.resetKickoff(this.kickoffSeed++);
    this.goalResetAt = -1;
    this.resetHistory();
    this.cam.snap();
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
    if (what === 'car' && hitboxOf(s.car.body) !== this.arenaHitbox) this.newArena();
    if (what === 'camera') { this.cam.settings = s.camera; this.resize(); }
    if (what === 'keys') applyBindings(s.keys);
    if (what === 'game') {
      this.cam.ballCam = s.ballCam;
      if (!s.prediction) this.world.setPrediction(null);
      const wantBot = s.bot !== (this.botId !== 0);
      const boostCfg = this.arenaUnlimited !== s.unlimitedBoost;
      if (wantBot || boostCfg) this.newArena();
    }
    saveSettings(s);
  }

  // ---------------- per frame ----------------
  private frame(dt: number) {
    this.time += dt;
    const a = this.controls.read();
    this.handleButtons(a);

    if (this.menu.open) {
      // frozen while the menu is open
    } else if (this.paused) {
      const step = Math.max(1, Math.round(dt * TICK_RATE * 2)); // scrub at 2x speed while held
      if (a.scrubBack) this.scrubTo(this.scrubTick - step);
      if (a.scrubFwd) this.scrubTo(this.scrubTick + step);
    } else {
      this.acc += dt;
      while (this.acc >= DT) { this.tick(a); this.acc -= DT; }
    }
    const alpha = this.paused ? 1 : this.acc / DT;
    this.render(dt, alpha);
  }

  private handleButtons(a: Actions) {
    if (a.ballCamToggle) { this.cam.ballCam = !this.cam.ballCam; this.settings.ballCam = this.cam.ballCam; saveSettings(this.settings); this.hud.toast(this.cam.ballCam ? 'Ball cam' : 'Car cam'); }
    if (a.help) this.hud.toggleHelp();
    if (a.reset || a.kickoff) { this.kickoff(); this.hud.toast(a.reset ? 'Reset' : 'Kickoff'); }
    if (a.pop) this.popBall();
    if (a.prediction) { this.settings.prediction = !this.settings.prediction; saveSettings(this.settings); if (!this.settings.prediction) this.world.setPrediction(null); this.hud.toast(`Ball prediction ${this.settings.prediction ? 'on' : 'off'}`); }
    if (a.bot) { this.settings.bot = !this.settings.bot; saveSettings(this.settings); this.newArena(); this.hud.toast(this.settings.bot ? 'Bot opponent on' : 'Bot opponent off'); }
    if (a.unlimited) { this.settings.unlimitedBoost = !this.settings.unlimitedBoost; saveSettings(this.settings); this.newArena(); this.hud.toast(`Unlimited boost ${this.settings.unlimitedBoost ? 'on' : 'off'}`); }
    if (a.pause) this.togglePause();
  }

  // ---------------- simulation ----------------
  private tick(a: Actions) {
    const inputs = new Map<number, Input>();
    inputs.set(this.playerId, toSimInput(a));
    if (this.botId) inputs.set(this.botId, this.botInput(this.cur, this.botId));
    this.applyAndStep(inputs);
    this.frames.push({ inputs });
    const tick = Number(this.cur.tick);
    if ((tick - this.startTick) % KEYFRAME_EVERY === 0) this.keyframes.set(tick, this.arena.snapshot());
    this.trimHistory();

    for (const e of this.arena.pollEvents()) {
      if (e.type === EventType.Goal && this.goalResetAt < 0) {
        this.score[e.a]++;
        this.hud.goal(e.a, this.score);
        this.goalResetAt = this.time + 2.5;
      }
      if (e.type === EventType.Demo) this.hud.toast(e.b === this.playerId ? 'Demolished!' : 'Demolition!');
    }
    if (this.goalResetAt > 0 && this.time >= this.goalResetAt) this.kickoff();

    if (this.settings.prediction && --this.predictCountdown <= 0) { this.predictBall(); this.predictCountdown = PREDICT_EVERY; }
  }

  private applyAndStep(inputs: Map<number, Input>) {
    for (const [id, inp] of inputs) this.arena.setInput(id, inp);
    this.arena.step(1);
    this.prev = this.cur;
    this.cur = this.arena.getState();
    for (const c of this.cur.cars) {
      const before = this.boostPrev.get(c.id) ?? c.boost;
      const pressed = inputs.get(c.id)?.boost ?? false;
      this.boosting.set(c.id, pressed && (c.boost < before || (this.settings.unlimitedBoost && c.boost > 0)));
      this.boostPrev.set(c.id, c.boost);
    }
  }

  private trimHistory() {
    const maxFrames = HISTORY_SECONDS * TICK_RATE;
    if (this.frames.length <= maxFrames + KEYFRAME_EVERY) return;
    const drop = this.frames.length - maxFrames;
    const newStart = this.startTick + drop;
    // newStart must be a keyframe: round up to the next one
    const aligned = this.startTick + Math.ceil(drop / KEYFRAME_EVERY) * KEYFRAME_EVERY;
    this.frames.splice(0, aligned - this.startTick);
    for (const k of this.keyframes.keys()) if (k < aligned) this.keyframes.delete(k);
    this.startTick = aligned;
    void newStart;
  }

  // ---------------- rewind ----------------
  private togglePause() {
    if (!this.paused) {
      this.paused = true;
      this.scrubTick = Number(this.cur.tick);
      this.hud.toast('Paused: hold [ or ] to rewind, P to play from here');
    } else {
      // Take over from the scrubbed moment: drop the future
      const keep = this.scrubTick - this.startTick;
      this.frames.length = Math.max(0, keep);
      for (const k of this.keyframes.keys()) if (k > this.scrubTick) this.keyframes.delete(k);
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
    if (this.settings.prediction) this.predictBall();
  }

  // ---------------- extras ----------------
  private popBall() {
    const car = this.cur.cars.find((c) => c.id === this.playerId);
    if (!car) return;
    const [x, y] = car.body.pos, f = car.body.rot;
    const ball = { ...this.cur.ball, pos: [x + f[0] * 900, y + f[1] * 900, 300] as [number, number, number],
      vel: [-f[0] * 350, -f[1] * 350, 1250] as [number, number, number], angVel: [0, 0, 0] as [number, number, number] };
    this.arena.setBall(ball);
    this.resetHistory();
    this.hud.toast('Ball popped');
  }

  private predictBall() {
    this.predictor.setBall(this.cur.ball);
    const pts: number[] = [];
    for (let i = 0; i < PREDICT_TICKS; i += 4) {
      this.predictor.step(4);
      const b = this.predictor.getState().ball;
      pts.push(b.pos[0], b.pos[1], b.pos[2]);
    }
    this.world.setPrediction(pts);
  }

  /** Simple ball chaser: drive to a point behind the ball (relative to the blue goal) and boost when aligned. */
  private botInput(s: SimState, id: number): Input {
    const car = s.cars.find((c) => c.id === id);
    if (!car) return {};
    const b = s.ball.pos, c = car.body.pos, r = car.body.rot;
    const goalY = -5200;
    let tx = b[0], ty = b[1];
    const gx = b[0] - 0, gy = b[1] - goalY, gl = Math.hypot(gx, gy) || 1;
    tx += (gx / gl) * 140; ty += (gy / gl) * 140;
    const dx = tx - c[0], dy = ty - c[1];
    const ahead = dx * r[0] + dy * r[1], side = dx * r[3] + dy * r[4];
    const ang = Math.atan2(side, ahead);
    const dist = Math.hypot(dx, dy);
    return {
      throttle: Math.abs(ang) > 2.6 && dist < 900 ? -1 : 1,
      steer: Math.max(-1, Math.min(1, ang * 2.5)),
      boost: Math.abs(ang) < 0.25 && dist > 700,
      handbrake: Math.abs(ang) > 1.4 && dist > 400,
      jump: b[2] > 250 && b[2] < 500 && dist < 350 && car.onGround,
    };
  }

  // ---------------- draw ----------------
  private render(dt: number, alpha: number) {
    this.world.draw(this.prev, this.cur, alpha, this.boosting, dt, this.time);
    const me = this.cur.cars.find((c) => c.id === this.playerId);
    if (me) {
      const b = me.body;
      const pc = this.prev.cars.find((c) => c.id === this.playerId) ?? me;
      const t = alpha;
      const car = toThree(pc.body.pos[0] + (b.pos[0] - pc.body.pos[0]) * t, pc.body.pos[1] + (b.pos[1] - pc.body.pos[1]) * t, pc.body.pos[2] + (b.pos[2] - pc.body.pos[2]) * t);
      const ball = toThree(...this.cur.ball.pos);
      this.cam.update(dt, car, toThree(b.rot[0], b.rot[1], b.rot[2]), toThree(...b.vel), ball);
      const speed = Math.hypot(...b.vel);
      this.hud.update({
        boost: me.boost, speed, supersonic: me.isSupersonic, unlimited: this.settings.unlimitedBoost,
        score: this.score, paused: this.paused,
        timeline: this.paused ? { pos: this.scrubTick - this.startTick, len: this.frames.length } : null,
        ballCam: this.cam.ballCam, gamepad: this.controls.gamepadName,
      });
    }
    this.world.render(this.cam.cam);
  }
}


// The 120 Hz fixed-step loop. Freeplay and matches (1v1-3v3 with bots), rewind (snapshots + recorded
// inputs), ball prediction, creative-mode physics/pieces/custom car and Lua game modes.
import { Team, EventType, TICK_RATE } from '../sim/openleague-sim.ts';
import type { OpenLeagueSim, Arena, SimState, Input, HitboxInfo, Body } from '../sim/openleague-sim.ts';
import { Controls, toSimInput, applyBindings, DEFAULT_KEYS, type Actions } from './input.ts';
import { ChaseCamera, toThree } from './camera.ts';
import { World, resolveStyle, bodyQuat, type ResolvedStyle } from './render.ts';
import { Quaternion } from 'three';
import { Menu, type Change } from './menu.ts';
import { saveSettings, keyLabel, hitboxOf, BODIES, DEFAULT_SETTINGS, type Settings, type CarStyle } from './settings.ts';
import { Hud } from './hud.ts';
import { Bot, predictBall, type BallPath } from './bots.ts';
import { pieceTriangles, orientedTriangles, isMoving, motionOf, ballSlots, ballHome, mainBall, GAME_MODES } from './pieces.ts';
import { ballConfig } from './mainball.ts';
import { Course, fmtTime, type CourseApi } from './course.ts';
import type { Nav } from './nav.ts';
import { HideSeek, MiniGame, Sumo, SUMO_BUMP, type Round, type RoundApi } from './rounds.ts';
import { navOf, type Draft } from './commands.ts';
import { Touch } from './touch.ts';
import { Twists, type TwistApi } from './twists.ts';
import { Tutorial, recoverMap } from './tutorial.ts';
import { Homing, Hunter, Keeper, type GoalOf, type Practice } from './homing.ts';
import { Powers, type PowerApi } from './powers.ts';
import { assetTriangles, hydrate } from './assets.ts';
import { Editor } from './editor.ts';
import { Mode } from '../sim/openleague-sim.ts';
import { ModeScript, loadFengari, type ScriptApi } from './script.ts';

const DT = 1 / TICK_RATE;
const KEYFRAME_EVERY = TICK_RATE;      // snapshot once a second
const HISTORY_SECONDS = 30;            // rewind window
const PATH_EVERY = 6;                  // ball prediction refresh (20 Hz)
const COUNTDOWN_TICKS = 3 * TICK_RATE; // kickoff countdown in matches
const GOAL_PAUSE = 2.5;                // seconds of celebration before the next kickoff

type Ghost = number[][]; // [x,y,z, qx,qy,qz,qw] in view space every GHOST_EVERY ticks
const GHOST_EVERY = 6;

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
  private lastPhysics: Record<string, number | undefined> = {};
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
  // maps
  private course: Course | null = null;
  private round: Round | null = null;    // hide and seek, minigames
  private nav: { key: string; nav: Nav } | null = null;
  private lastScore: number | null = null;
  private touch: Touch | null = null;    // lava
  private twists: Twists | null = null;
  private powers: Powers | null = null;
  private keepers = new Map<number, { k: Keeper; practice: Practice }>(); // bots against the seeker ball
  private hunters = new Map<number, Hunter>();  // the same for balls that hunt players
  private seekers = new Map<number, Homing>(); // by extra ball, -1 = the main ball
  private editor: Editor;
  private camBall = -1;
  private ghostRun: Ghost = [];
  private ghostBest: Ghost | null = null;
  private loadingAssets = false;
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
    this.settings = settings; this.lastPhysics = { ...settings.creative.physics } as Record<string, number | undefined>;
    applyBindings(settings.keys);
    this.controls = new Controls(canvas);
    recoverMap(this.settings.creative); // a lesson was cut off last time
    this.menu = new Menu(menuRoot, sim, settings, this.controls, (what) => this.onSettings(what));
    this.menu.onEdit = () => this.openEditor(); this.menu.onLearn = (id) => this.tutorial.start(id);
    addEventListener('keydown', (e) => {
      if (e.code === 'Tab' && !this.menu.open && !this.editor.active) { e.preventDefault(); if (!e.repeat) this.openEditor(); return; }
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
    this.world.setMap(this.settings.creative.pieces, this.settings.creative.zones, { ...this.settings.creative.map, ball: this.mapHasBall });
    this.world.setExtraBalls(ballSlots(this.settings.creative.zones).map((q) => this.settings.creative.zones[q.zone].ball!));
    this.editor = new Editor(document.getElementById('editor')!, canvas, this.world, {
      creative: () => this.settings.creative, save: () => saveSettings(this.settings), toast: (t, ms) => this.hud.toast(t, ms),
      menu: () => this.menu.toggle(true), menuOpen: () => this.menu.open, play: (from) => this.leaveEditor(from), tutorial: () => this.tutorial.choose(),
    });
    this.tutorial = new Tutorial(document.getElementById('lesson')!, {
      creative: () => this.settings.creative, menuOpen: () => this.menu.open, focus: () => this.canvas.focus(),
      changed: () => { this.settings.mode = 'freeplay'; this.score = [0, 0]; if (this.editor.active) this.editor.begin(); else this.newArena(); this.loadScript(); saveSettings(this.settings); },
      enter: (cam) => { if (this.menu.open) this.menu.toggle(false); if (!this.editor.active) this.openEditor(); this.editor.begin(cam); },
      find: (q) => this.editor.wayTo(q),
      count: () => { this.editor.resetCounts(); this.goals = 0; },
      dragging: () => this.editor.active && this.editor.dragging,
      state: () => ({ ...this.editor.lessonState(), playing: !this.editor.active, goals: this.goals, finished: !!this.course?.done, passed: this.course?.passed ?? 0 }),
    });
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
    const c = { ...this.settings.creative.physics, ...ballConfig(this.main) };
    // Freeplay's unlimited boost is a convenience on top of whatever physics the creative mod sets
    // (timed courses always use real boost, so best times are comparable)
    const timed = this.settings.creative.zones.some((z) => z.kind === 'finish');
    if (this.gameMode === 'mini' && this.settings.creative.map.rules.game === 'sumo') return { bumpForceScale: SUMO_BUMP, ...c };
    if (this.settings.creative.map.freeBoost || this.settings.creative.map.twists?.seeker || this.settings.creative.map.twists?.hunter) return { ...c, boostUsedPerSecond: 0 };
    return this.settings.mode === 'freeplay' && this.settings.unlimitedBoost && !timed && !this.hasRounds ? { ...c, boostUsedPerSecond: 0 } : { ...c };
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

  /** The mode the map is set to (a match against bots is always played by the normal rules). */
  private get gameMode() { return this.settings.mode === 'match' ? 'default' : this.settings.creative.map.mode; }
  private get hasRounds() { return this.gameMode === 'hide' || this.gameMode === 'mini'; }
  private get openWorld() { return this.settings.creative.map.base === 'open'; }
  /** Four walls and two goals, built in or taken apart: bots know what to do here. */
  private get pitch() { return !this.openWorld || !!this.settings.creative.map.pitch; }
  private get main() { return mainBall(this.settings.creative.zones, this.settings.creative.map); }
  private get mapHasBall() { return this.settings.creative.map.ball || this.settings.mode === 'match'; } // a match needs its ball
  private get needsPredictor() { return this.mapHasBall && (this.settings.prediction || this.settings.mode === 'match' || (this.settings.bot && !this.hasRounds)); }

  /** The map as the sim sees it: still pieces merged into one mesh, moving ones as movers. */
  private buildArena(extras = true): Arena {
    const c = this.settings.creative, solid = c.pieces.filter((p) => !p.ghost);
    const arena = this.sim.createArena({ ...this.physics(), mode: this.openWorld ? Mode.Void : Mode.Soccar });
    const still = solid.filter((p) => !isMoving(p)).map((p) => pieceTriangles(p, assetTriangles)), n = still.reduce((a, t) => a + t.length, 0);
    let skipped = 0;
    arena.edit(() => {
      if (n) {
        const all = new Float32Array(n); let o = 0; for (const t of still) { all.set(t, o); o += t.length; }
        for (let i = 0; i < n; i++) all[i] = Math.max(-19999, Math.min(19999, all[i]));
        const MAX = 190_000 * 9; for (let i = 0; i < n; i += MAX) arena.addStaticMesh(all.subarray(i, i + MAX));
      }
      for (const p of solid.filter(isMoving)) { const t = orientedTriangles(p, assetTriangles); if (t.length) try { arena.addMover(t, motionOf(p)); } catch { skipped++; } }
      if (extras) for (const s of ballSlots(c.zones)) {
        const b = c.zones[s.zone].ball!;
        arena.addBall({ radius: b.radius, mass: b.mass, maxSpeed: b.maxSpeed, drag: b.drag, restitution: b.bounce, friction: b.friction, hitForceScale: b.hit, gravityScale: b.gravity }, false, still0(ballHome(c.zones[s.zone])));
      }
    });
    arena.enableBall(this.mapHasBall);
    if (skipped) this.hud.toast(`${skipped} moving pieces were left out (64 at most, 50,000 triangles each)`, 4000);
    return arena;
  }

  private newArena() {
    this.loadAssets();
    this.arena?.destroy();
    this.cars.clear();
    const s = this.settings;
    this.arena = this.buildArena();
    // the predictor sees the same physics and pieces, so the prediction line bends off them correctly
    this.predictor.destroy();
    this.predictor = this.needsPredictor ? this.buildArena(false) : this.sim.createArena();

    const custom = s.creative.car.enabled;
    const size = s.creative.map.twists?.size, hb = resize(this.playerHitbox(), size);
    const rules = s.creative.map.rules, hide = this.gameMode === 'hide', team = hide && rules.role === 'seek' ? Team.Orange : Team.Blue; // the seeker is orange
    this.round = null; this.finished = false;
    this.playerId = custom || size ? this.arena.addCarCustom(hb, team) : this.arena.addCar(hitboxOf(s.car.body), team);
    this.cars.set(this.playerId, { hitbox: hb, style: s.car, team, bot: null, model: custom ? s.creative.car.model : null });

    const addBot = (team: number, n: number, ball = true) => {
      const body = BODIES[(n * 2 + team + 1) % BODIES.length];
      const box = resize(this.sim.hitbox(body.hitbox), size), id = size ? this.arena.addCarCustom(box, team) : this.arena.addCar(body.hitbox, team);
      const style: CarStyle = { ...DEFAULT_SETTINGS.car, body: body.id, shade: n % 4, accent: (n + team * 2) % 6, rims: n % 4, flame: team ? 0 : 1 };
      this.cars.set(id, { hitbox: box, style, team, bot: ball ? new Bot(id, team, s.difficulty, n + 1) : null, model: null });
      return id;
    };
    const others = hide ? Array.from({ length: rules.hiders }, (_, i) => addBot(rules.role === 'hide' && i === 0 ? 1 : 0, i, false)) : this.gameMode === 'mini' && rules.game === 'sumo' ? Array.from({ length: rules.rivals }, (_, i) => addBot(1, i, false)) : [];
    if (s.mode === 'match') {
      for (let i = 1; i < s.teamSize; i++) addBot(0, i);
      for (let i = 0; i < s.teamSize; i++) addBot(1, i);
      this.score = [0, 0];
      this.clock = s.matchMinutes * 60 * TICK_RATE;
      this.overtime = false; this.overtimeTicks = 0; this.finished = false;
    } else if (s.bot && this.pitch && this.mapHasBall && !this.hasRounds) addBot(1, 0);
    this.world?.setBallRadius(this.arena.getConfig().ballRadius);
    this.world?.setMap(s.creative.pieces, s.creative.zones, { ...s.creative.map, ball: this.mapHasBall });
    this.world?.setExtraBalls(ballSlots(s.creative.zones).map((q) => s.creative.zones[q.zone].ball!));
    this.cam.walls = this.pitch;
    if (this.openWorld) for (const m of this.cars.values()) if (m.bot) { const d = m.team ? -1 : 1, opp = this.goalOf(m.team, [0, d * 5200]), own = this.goalOf(1 - m.team, [0, -d * 5120]); m.bot.goals = opp && own ? { opp: [opp[0], opp[1], 0], own: [own[0], own[1], 0] } : null; }
    this.touch = new Touch(s.creative.pieces, assetTriangles);
    this.course = s.creative.zones.some((z) => !z.main) || this.openWorld || this.touch.any ? new Course(s.creative.zones, s.creative.map, this.playerId, this.loadBest()) : null;
    if (this.course && this.touch.any) this.course.touching = (c) => this.touch!.hit(c, this.cars.get(c.id)!.hitbox, Number(this.cur.tick));
    this.twists = s.creative.map.twists ? new Twists(s.creative.map.twists, this.arena.getConfig(), this.mapHasBall, (Date.now() & 0xffff) + 1) : null;
    this.powers = s.creative.map.twists?.powers ? new Powers(s.creative.map.twists.powers, this.mapHasBall, this.playerId, (Date.now() & 0xffff) + 3) : null;
    this.seekers.clear(); for (const e of this.keepers.values()) e.practice.arena.destroy(); this.keepers.clear(); if ((s.creative.map.twists?.seeker || this.main?.ball!.seeker === true) && this.mapHasBall) this.seekers.set(-1, new Homing());
    this.hunters.clear(); if ((s.creative.map.twists?.hunter || this.main?.ball!.seeker === 'player') && this.mapHasBall) this.hunters.set(-1, new Hunter());
    ballSlots(s.creative.zones).forEach((q, i) => { const k = s.creative.zones[q.zone].ball!.seeker; if (k === 'player') this.hunters.set(i, new Hunter(true)); else if (k) this.seekers.set(i, new Homing()); });
    if (s.creative.map.twists?.dark) this.world?.goDark();
    if (this.course) this.course.onBest = (t) => this.saveBest(t);
    if (this.gameMode === 'mini' && rules.game === 'sumo') {
      const nav = this.buildNav(), k = ['rookie', 'pro', 'allstar'].indexOf(s.difficulty);
      if (nav.nodes.length < 9) this.hud.toast('Sumo needs a platform with Starts on it. Press Tab, Party Arenas, Sumo platform.', 6000);
      else this.round = new Sumo(nav, s.creative.map, s.creative.zones, this.playerId, others, { roundTime: rules.roundTime, speed: [1100, 1600, 2200][k], seed: (Date.now() & 0xffff) + 1 });
    } else if (this.gameMode === 'mini') this.round = new MiniGame(s.creative.zones, s.creative.map, this.playerId, rules);
    if (hide) {
      const nav = this.buildNav(), k = s.difficulty === 'rookie' ? 0 : s.difficulty === 'pro' ? 1 : 2;
      if (nav.nodes.length < 30) this.hud.toast('Hide and Seek needs more ground to drive on. Press Tab to build some, or load a template.', 6000);
      else this.round = new HideSeek(nav, s.creative.zones, this.playerId, others, { role: rules.role, hideTime: rules.hideTime, roundTime: rules.roundTime, seekSpeed: [1150, 1500, 2100][k], runSpeed: [950, 1200, 1400][k], seed: (Date.now() & 0xffff) + 1 });
    }
    this.lastScore = this.round ? this.loadBest() : null;
    this.world?.clearGhost();
    this.kickoff();
  }

  /** Where cars can drive on this map; kept until the map changes. */
  private buildNav(): Nav {
    const { pieces, zones, map } = this.settings.creative, starts = zones.filter((z) => z.kind === 'start'), key = JSON.stringify([pieces, starts, map.base, pieces.map((p) => (p.asset ? !!assetTriangles(p.asset) : 0))]);
    if (this.nav?.key === key) return this.nav.nav;
    const nav = navOf(this.settings.creative as unknown as Draft, assetTriangles);
    this.nav = { key, nav }; return nav;
  }

  private readonly twistApi: TwistApi = {
    setBall: (b) => { this.arena.setBall(b); this.cur = this.arena.getState(); this.path = null; },
    setCar: (c) => { this.arena.setCar(c); this.cur = this.arena.getState(); this.cam.snap(); },
    config: (c) => { this.arena.setConfig({ ...this.arena.getConfig(), ...c }); if (this.needsPredictor) this.predictor.setConfig({ ...this.predictor.getConfig(), ...c }); for (const e of this.keepers.values()) e.practice.arena.setConfig({ ...e.practice.arena.getConfig(), ...c }); if (c.ballRadius) this.world?.setBallRadius(c.ballRadius); this.cur = this.arena.getState(); this.path = null; },
    message: (t) => this.hud.toast(t, 1400),
  };

  private readonly powerApi: PowerApi = { setBall: (b) => this.twistApi.setBall(b), setCar: (c) => { this.arena.setCar(c); this.cur = this.arena.getState(); }, message: (t) => this.hud.toast(t, 1400), fx: (kind, at) => this.world?.burst(at, kind) };
  /** The goal a team scores in: the nearest one on the map, or the stadium's. */
  private readonly goalOf: GoalOf = (team, pos) => {
    let best: number[] | null = null, d = Infinity; for (const z of this.settings.creative.zones) if (z.kind === 'goal' && z.team === team) { const q = Math.hypot(z.x - pos[0], z.y - pos[1]); if (q < d) { d = q; best = [z.x, z.y, z.z + Math.min(z.h / 2, 170)]; } }
    return best ?? (this.openWorld ? null : [0, team === 0 ? 5300 : -5300, 150]);
  };
  private guards(id: number) {
    const h = this.seekers.get(-1), c = h && this.pitch && this.cur.cars.find((q) => q.id === id); if (!h || !c) return null;
    let e = this.keepers.get(id);
    if (!e) { // its own hidden arena to rehearse saves in, with the same map, physics and car
      const m = this.cars.get(id)!, arena = this.buildArena(false), mates = this.cur.cars.filter((q) => q.team === c.team), bots = mates.filter((q) => q.id !== this.playerId);
      arena.setConfig(this.arena.getConfig()); e = { k: new Keeper(id, Math.max(0, ['rookie', 'pro', 'allstar'].indexOf(this.settings.difficulty)), bots.findIndex((q) => q.id === id), bots.length === mates.length && bots[0]?.id === id), practice: { arena, id: arena.addCarCustom(m.hitbox, 0), radius: 91 } }; this.keepers.set(id, e);
    }
    e.practice.radius = this.arena.getConfig().ballRadius; return e.k.act(c, this.cur.ball, h, this.path, Number(this.cur.tick), this.goalOf, e.practice);
  }
  /** Balls that hunt players: steer them, and throw whoever they catch. */
  private hunt() {
    for (const [i, h] of this.hunters) {
      const b = i < 0 ? this.cur.ball : this.cur.balls[i]?.body; if (!b || (i >= 0 && !this.cur.balls[i].active)) { h.reset(); continue; }
      const r = h.tick(b, i < 0 ? this.arena.getConfig().ballRadius : this.settings.creative.zones[ballSlots(this.settings.creative.zones)[i].zone].ball!.radius, this.cur.cars);
      if (r.vel) { if (i < 0) this.arena.setBall({ ...b, vel: r.vel }); else this.arena.setExtraBall(i, true, { ...b, vel: r.vel }); }
      if (r.marked === this.playerId) this.hud.toast("It's after you!", 900);
      const c = r.caught === null ? null : this.cur.cars.find((q) => q.id === r.caught);
      if (c) { const d = [c.body.pos[0] - b.pos[0], c.body.pos[1] - b.pos[1]], l = Math.hypot(d[0], d[1]) || 1; this.arena.setCar({ ...c, onGround: false, body: { ...c.body, vel: [(d[0] / l) * 1300, (d[1] / l) * 1300, 750], angVel: [(-d[1] / l) * 4.5, (d[0] / l) * 4.5, 2] } }); this.world?.burst([...c.body.pos], 'shove'); if (c.id === this.playerId) this.hud.toast('Caught!', 1200); }
      this.cur = this.arena.getState();
    }
  }
  private seek() {
    for (const [i, h] of this.seekers) {
      const b = i < 0 ? this.cur.ball : this.cur.balls[i]?.body; if (!b || (i >= 0 && !this.cur.balls[i].active)) { h.reset(); continue; }
      const v = h.tick(b, i < 0 ? this.arena.getConfig().ballRadius : this.settings.creative.zones[ballSlots(this.settings.creative.zones)[i].zone].ball!.radius, this.cur.cars, this.goalOf); if (!v) continue;
      if (i < 0) this.arena.setBall({ ...b, vel: v }); else this.arena.setExtraBall(i, true, { ...b, vel: v }); this.cur = this.arena.getState();
    }
  }

  /** Take in a map from outside (the page API or the live link). */
  applyDraft(d: Draft) {
    Object.assign(this.settings.creative, { name: d.name, physics: d.physics, map: d.map, pieces: d.pieces, zones: d.zones }); this.settings.mode = 'freeplay'; saveSettings(this.settings);
    if (this.editor.active) this.editor.reload(); else { this.score = [0, 0]; this.newArena(); }
  }
  /** Look at the map from outside, for the page API: a JPEG data URL. */
  picture(from?: number[], at?: number[]): string {
    const c = this.settings.creative, playing = !this.editor.active; if (playing) this.world.setMap(c.pieces, c.zones, { ...c.map, ball: this.mapHasBall }, true);
    const url = this.world.picture(this.editor.viewFrom(from, at)); if (playing) this.newArena(); return url;
  }

  private readonly roundApi: RoundApi = {
    touching: (c) => !!this.touch?.any && !!this.cars.get(c.id) && this.touch.hit(c, this.cars.get(c.id)!.hitbox, Number(this.cur.tick)),
    setCar: (c) => this.courseApi.setCar(c),
    removeCar: (id) => { this.arena.removeCar(id); this.cars.delete(id); this.boosting.delete(id); this.boostPrev.delete(id); this.cur = this.arena.getState(); },
    message: (t, ms = 2200) => this.hud.toast(t, ms),
    throwBall: (n, at) => { this.course?.throwAt(n, at, this.courseApi); },
    end: (title, detail, score) => {
      const best = this.lastScore, better = score !== null && score > 0 && (best === null || (this.round!.lowerIsBetter ? score < best : score > best)), show = (v: number) => (this.gameMode === 'mini' && this.settings.creative.map.rules.game === 'goals' ? String(v) : fmtTime(v));
      if (better) { this.saveBest(score!); this.lastScore = score; }
      this.finished = true; const key = keyLabel(this.settings.keys.reset ?? DEFAULT_KEYS.reset?.[0] ?? 'KeyR');
      this.hud.banner(title, `${detail}${better ? '  ·  new best!' : best !== null ? `  ·  best ${show(best)}` : ''}\n${key} to play again, Esc for modes and maps, Tab to edit`);
    },
  };

  // ---------------- maps: files, best times, editor ----------------
  private async loadAssets() {
    const refs = this.settings.creative.assets;
    if (this.loadingAssets || !refs.some((r) => !assetTriangles(r.id))) return;
    this.loadingAssets = true;
    const missing = await hydrate(refs);
    this.loadingAssets = false;
    if (missing.length) this.hud.toast(`Missing 3D file${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Import again in the editor.`, 5000);
    if (missing.length < refs.length) { if (this.editor.active) this.editor.refresh(); else this.newArena(); }
  }

  /** Times belong to a layout: editing the course starts a fresh record. */
  private timeKey() {
    const { pieces, zones, map } = this.settings.creative, s = JSON.stringify([pieces, zones, this.settings.creative.physics, ...(this.hasRounds ? [map.mode, map.rules, this.gameMode === 'hide' || map.rules.game === 'sumo' ? this.settings.difficulty : 0] : []), ...(map.twists || map.freeBoost ? [map.twists, map.freeBoost] : [])]); let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return `openleague.best.${h.toString(36)}`;
  }
  private loadBest(): number | null {
    this.ghostBest = null;
    try { const b = JSON.parse(localStorage.getItem(this.timeKey()) ?? 'null'); if (b) { this.ghostBest = b.g; return b.t; } } catch { /* unavailable */ }
    return null;
  }
  private saveBest(t: number) {
    this.ghostBest = this.ghostRun;
    try { localStorage.setItem(this.timeKey(), JSON.stringify({ t, g: this.ghostRun })); } catch { /* full or unavailable */ }
  }

  openEditor() {
    if (this.settings.mode === 'match') { this.hud.toast('The map editor works in Freeplay (Esc, Play)'); return; }
    const me = this.cur.cars.find((c) => c.id === this.playerId);
    if (this.menu.open) this.menu.toggle(false);
    this.controls.suspended = true;
    document.exitPointerLock?.();
    this.world.setPrediction(null); this.world.setGhost(null, this.sim.hitbox(0), this.styleOf(0, this.playerId));
    this.editor.open(me ? { pos: [...me.body.pos], yaw: (Math.atan2(me.body.rot[1], me.body.rot[0]) * 180) / Math.PI } : undefined);
  }

  private leaveEditor(from?: { pos: [number, number, number]; yaw: number }) {
    this.editor.close(); this.controls.suspended = false; this.canvas.focus();
    this.newArena();
    if (this.openWorld && !this.settings.creative.pieces.some((p) => !p.ghost)) this.hud.toast('Nothing to drive on yet. Press Tab and add a Block, or switch World to Stadium.', 5000);
    if (!from) return;
    const me = this.cur.cars.find((c) => c.id === this.playerId); if (!me) return;
    this.arena.setCar({ ...Course.carAt(me, { kind: 'start', name: '', x: from.pos[0], y: from.pos[1], z: from.pos[2], rot: from.yaw, w: 0, l: 0, h: 0 }), onGround: false, boost: 100 });
    if (this.mapHasBall) { const r = (from.yaw * Math.PI) / 180; this.arena.setBall({ ...this.cur.ball, pos: [from.pos[0] + Math.cos(r) * 900, from.pos[1] + Math.sin(r) * 900, from.pos[2] + 200], vel: [0, 0, -1], angVel: [0, 0, 0] }); }
    this.path = null; this.resetHistory(); this.cam.snap();
  }

  private readonly courseApi: CourseApi = {
    setCar: (c) => { this.arena.setCar(c); this.cur = this.arena.getState(); },
    setBall: (p, v) => { this.arena.setBall({ ...this.cur.ball, pos: p as [number, number, number], vel: v as [number, number, number] }); this.cur = this.arena.getState(); this.path = null; },
    setExtra: (i, pos, vel) => {
      this.arena.setExtraBall(i, !!pos, pos ? { ...still0(pos), vel: vel as [number, number, number] } : undefined);
      this.cur = this.arena.getState();
    },
    message: (t) => this.hud.toast(t, 2200),
    goal: (team, ball = -1, worth = 1) => this.scoreGoal(team, ball, worth),
    enter: (zone, id) => this.script?.enter(zone, id),
  };

  private tutorial!: Tutorial;
  private goals = 0; // scored since a lesson step began
  private scoreGoal(team: number, ball = -1, worth = 1) {
    this.goals++;
    if (this.round?.goal(worth)) { // the clock keeps running: just put that ball back
      if (ball >= 0) this.course?.sendHome(ball, this.courseApi); else if (this.openWorld || this.main) this.resetBall(); else this.courseApi.setBall([0, 0, 95], [0, 0, -1]);
      this.hud.toast('Goal!', 900); return;
    }
    if (this.goalResetAt >= 0) return;
    this.score[team] += worth;
    this.script?.goal(team);
    this.hud.goal(team, this.score);
    this.goalResetAt = this.time + GOAL_PAUSE;
    if (this.overtime) this.endMatch();
  }

  /** R on a course: back to the last checkpoint. Returns false when there's nothing to go back to. */
  private respawn() {
    const me = this.cur.cars.find((c) => c.id === this.playerId);
    if (!me || !this.course || this.course.done || !this.course.passed || !this.course.respawn(me, this.courseApi)) return false;
    this.prev = this.cur; this.cam.snap(); return true;
  }

  private kickoff() {
    this.hud.hideBanner();
    this.arena.resetKickoff(this.kickoffSeed++);
    if (this.course) {
      this.cur = this.arena.getState(); this.course.restart(this.cur, this.courseApi); this.ghostRun = [];
      const s = this.course.starts[0];
      if (this.openWorld && this.mapHasBall && !this.pitch && !this.main) { const r = ((s?.rot ?? 90) * Math.PI) / 180; this.arena.setBall({ ...this.arena.getState().ball, pos: [(s?.x ?? 0) + Math.cos(r) * 1200, (s?.y ?? 0) + Math.sin(r) * 1200, (s?.z ?? 0) + 400], vel: [0, 0, -1], angVel: [0, 0, 0] }); }
    }
    const b = this.main; if (b && (b.x || b.y || b.z || b.hover || b.ball!.radius !== 91.25 || !this.pitch)) this.arena.setBall({ ...this.arena.getState().ball, pos: ballHome(b), vel: [0, 0, b.hover ? 0 : -1], angVel: [0, 0, 0] });
    this.twists?.reset(this.twistApi); this.powers?.reset(); for (const h of this.seekers.values()) h.reset(); for (const h of this.hunters.values()) h.reset(); for (const e of this.keepers.values()) e.k.reset();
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
    if (this.canRewind) this.keyframes.set(this.startTick, this.arena.snapshot());
    this.paused = false;
  }

  /** Zones and scripts act outside the sim's recorded inputs, so those maps can't be scrubbed. */
  private get canRewind() { return !this.script && !this.course && !this.round && !this.twists && !this.seekers.size && !this.hunters.size; }

  private resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.world?.resize(w, h);
    this.cam.resize(w, h);
    this.editor?.resize(w, h);
  }

  start() {
    const loop = (now: number) => {
      const dt = this.last ? Math.min((now - this.last) / 1000, 0.1) : 0;
      this.last = now;
      this.tutorial.tick(dt);
      this.frame(dt);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  say(t: string) { this.hud.toast(t, 2000); }
  /** Something is half-done in the editor (a drag or a road), so the map isn't settled. */
  get editing() { return this.tutorial.active || (this.editor.active && this.editor.midAction); }
  getSaved(): Settings { return this.settings; }

  private onSettings(what: Change) {
    const s = this.settings;
    if (what === 'mod') this.tutorial.mapReplaced();
    if (what === 'car' || what === 'match' || what === 'arena' || what === 'creative-car') this.newArena();
    if (what === 'camera') { this.cam.settings = s.camera; this.resize(); }
    if (what === 'keys') applyBindings(s.keys);
    if (what === 'physics') {
      const m = this.main, p = s.creative.physics as Record<string, number | undefined>, was = this.lastPhysics; this.lastPhysics = { ...p }; // a slider that was just moved also applies to a main ball that was edited on the map
      if (m) for (const [k, f] of [['ballRadius', 'radius'], ['ballMass', 'mass'], ['ballDrag', 'drag'], ['ballMaxSpeed', 'maxSpeed'], ['ballHitForceScale', 'hit']] as const) if (p[k] !== was[k] && p[k] !== undefined) m.ball![f] = p[k]!;
      // live: keeps cars and ball where they are
      this.arena.setConfig({ ...this.sim.defaultConfig(this.openWorld ? Mode.Void : Mode.Soccar), ...this.physics() });
      if (this.needsPredictor) this.predictor.setConfig({ ...this.sim.defaultConfig(this.openWorld ? Mode.Void : Mode.Soccar), ...this.physics() });
      this.world.setBallRadius(this.arena.getConfig().ballRadius);
      this.resetHistory();
    }
    if (what === 'script') this.loadScript();
    if (what === 'mod') { this.score = [0, 0]; if (this.editor.active) this.editor.refresh(); this.newArena(); this.loadScript(); }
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
    this.world.adapt(dt);
    if (this.editor.active) {
      if (!this.menu.open) this.editor.frame(dt, this.time);
      this.world.render(this.editor.cam); return;
    }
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

  private usePower = false;
  private powerHud() {
    if (!this.powers) return null; const p = this.powers.state(this.playerId), key = keyLabel(this.settings.keys.power ?? DEFAULT_KEYS.power[0]);
    return p.power ? { icon: p.power.icon, name: p.power.name, key: `${key} to use`, ready: 1 } : { icon: '', name: 'Next power-up', key: '', ready: Math.max(0, p.ready) };
  }
  private handleButtons(a: Actions) {
    if (a.power) this.usePower = true;
    const s = this.settings;
    if (a.ballCamToggle) { this.cam.ballCam = !this.cam.ballCam; s.ballCam = this.cam.ballCam; saveSettings(s); this.hud.toast(this.cam.ballCam ? 'Ball cam' : 'Car cam'); }
    if (a.help) this.hud.toggleHelp();
    if ((a.reset && this.finished) || ((a.reset || a.kickoff) && this.round)) { this.newArena(); this.hud.toast(this.round ? 'New round' : 'Rematch'); return; }
    if (a.reset && this.respawn()) return;
    if (a.reset || a.kickoff) { if (s.mode === 'match' && a.reset) { this.newArena(); this.hud.toast('New match'); } else { this.kickoff(); this.hud.toast(this.course?.timed ? 'Restart' : a.reset ? 'Reset' : 'Kickoff'); } }
    if (a.pop && s.mode === 'freeplay') this.popBall();
    if (a.prediction) { s.prediction = !s.prediction; saveSettings(s); if (s.prediction && this.mapHasBall) { this.predictor.destroy(); this.predictor = this.buildArena(false); this.path = null; } if (!s.prediction) this.world.setPrediction(null); this.hud.toast(`Ball prediction ${s.prediction ? 'on' : 'off'}`); }
    if (a.bot && s.mode === 'freeplay' && !this.hasRounds) { s.bot = !s.bot; saveSettings(s); this.newArena(); this.hud.toast(s.bot ? 'Bot opponent on' : 'Bot opponent off'); }
    if (a.unlimited && s.mode === 'freeplay') { s.unlimitedBoost = !s.unlimitedBoost; saveSettings(s); this.newArena(); this.hud.toast(`Unlimited boost ${s.unlimitedBoost ? 'on' : 'off'}`); }
    if (a.pause) this.togglePause();
  }

  // ---------------- simulation ----------------
  private tick(a: Actions) {
    if (this.needsPredictor && (!this.path || Number(this.cur.tick) % PATH_EVERY === 0)) {
      const h = this.seekers.get(-1), g = h && h.team >= 0 ? this.goalOf(h.team, this.cur.ball.pos) : null;
      const k = this.hunters.get(-1); let ahead = 0;
      this.path = predictBall(this.predictor, this.cur.ball, k ? (b, n) => { ahead += n; const at = k.aim(this.cur.cars, ahead); return at ? { ...b, vel: k.steer(b, at, n) } : b; } : h && g ? (b, n) => ({ ...b, vel: h.steer(b, g, n) }) : undefined);
      if (this.settings.prediction) this.world.setPrediction(this.path.pos.flat());
    }
    const inputs = new Map<number, Input>();
    const frozen = this.countdown > 0;
    inputs.set(this.playerId, frozen || this.round?.frozen(this.playerId) ? {} : toSimInput(a));
    if (this.round) for (const [id, i] of this.round.bots(this.cur)) inputs.set(id, i);
    for (const [id, m] of this.cars) if (m.bot) inputs.set(id, frozen ? {} : this.guards(id) ?? m.bot.act(this.cur, this.path!));
    if (this.script && !this.paused) this.script.tick(Number(this.cur.tick));
    this.applyAndStep(inputs);
    if (this.canRewind) {
      this.frames.push({ inputs });
      const tick = Number(this.cur.tick);
      if ((tick - this.startTick) % KEYFRAME_EVERY === 0) this.keyframes.set(tick, this.arena.snapshot());
      this.trimHistory();
    }
    this.round?.tick(this.cur, this.roundApi);
    if (this.course) {
      this.course.tick(this.cur, this.courseApi);
      const c = this.course, me = this.cur.cars.find((x) => x.id === this.playerId);
      if (me && c.timed && c.clock !== null && !c.done && c.clock % GHOST_EVERY === 0 && this.ghostRun.length < 6000) this.ghostRun.push(ghostPose(me));
      if (this.mapHasBall && this.openWorld && this.cur.ball.pos[2] < this.settings.creative.map.killZ) this.resetBall();
    }

    if (!this.countdown && this.goalResetAt < 0) { this.twists?.tick(this.cur, this.twistApi); if (this.seekers.size) this.seek(); if (this.hunters.size) this.hunt(); if (this.powers && !(this.round?.frozen(this.playerId))) this.powers.tick(this.cur, this.usePower, this.powerApi, this.arena.getConfig().ballRadius); }
    this.usePower = false;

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
      if (e.type === EventType.Goal && this.mapHasBall) this.scoreGoal(e.a); // a ball that's been taken out is parked behind the goal line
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
    if (!this.canRewind) { this.hud.toast(this.script ? 'Rewind is off while a game-mode script runs' : this.twists ? 'Rewind is off with twists' : 'Rewind is off on maps with zones'); return; }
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
    if (this.settings.prediction && this.needsPredictor) { this.path = predictBall(this.predictor, this.cur.ball); this.world.setPrediction(this.path.pos.flat()); }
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
        setCar: (id, v) => { const c = this.cur.cars.find((x) => x.id === id); if (c) this.courseApi.setCar({ ...c, onGround: false, body: { ...c.body, pos: [v[0], v[1], v[2]], vel: [v[3], v[4], v[5]] } }); },
        respawn: (id) => { const c = this.cur.cars.find((x) => x.id === id); if (c) this.course?.respawn(c, this.courseApi); },
        spawnBall: (name) => { if (!this.course?.spawn(name, this.courseApi)) this.hud.toast(`No ball spawner called "${name}"`); },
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
  private resetBall() {
    const m = this.main; if (m) { this.courseApi.setBall(ballHome(m), [0, 0, m.hover ? 0 : -1]); return; }
    if (this.pitch) { this.courseApi.setBall([0, 0, 95], [0, 0, -1]); return; }
    const s = this.course?.starts[0], me = this.cur.cars.find((c) => c.id === this.playerId), at = s ? [s.x, s.y, s.z] : me ? [...me.body.pos] : [0, 0, 0], r = ((s?.rot ?? 90) * Math.PI) / 180;
    this.courseApi.setBall([at[0] + Math.cos(r) * 1200, at[1] + Math.sin(r) * 1200, at[2] + 400], [0, 0, -1]);
  }
  private popBall() {
    const car = this.cur.cars.find((c) => c.id === this.playerId);
    if (!car) return;
    if (!this.mapHasBall) { this.hud.toast('This map has no main ball'); return; }
    const [x, y] = car.body.pos, f = car.body.rot;
    const ball = { ...this.cur.ball, pos: [x + f[0] * 900, y + f[1] * 900, 300] as [number, number, number],
      vel: [-f[0] * 350, -f[1] * 350, 1250] as [number, number, number], angVel: [0, 0, 0] as [number, number, number] };
    this.arena.setBall(ball);
    this.path = null;
    this.resetHistory();
    this.hud.toast('Ball popped');
  }

  // ---------------- draw ----------------
  private drawGhost(alpha: number) {
    const c = this.course, g = this.ghostBest;
    if (!c?.timed || !g || c.clock === null || c.done) { this.world.setGhost(null, this.sim.hitbox(0), this.styleOf(0, this.playerId)); return; }
    const t = (c.clock + alpha - 1) / GHOST_EVERY, i = Math.max(0, Math.floor(t)), a = g[i], b = g[i + 1] ?? a;
    if (!a) { this.world.setGhost(null, this.sim.hitbox(0), this.styleOf(0, this.playerId)); return; }
    const k = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) > 800 ? 0 : Math.max(0, t - i);
    const q = new Quaternion(a[3], a[4], a[5], a[6]).slerp(new Quaternion(b[3], b[4], b[5], b[6]), k);
    this.world.setGhost({ pos: [0, 1, 2].map((j) => a[j] + (b[j] - a[j]) * k), quat: q.toArray() }, this.cars.get(this.playerId)!.hitbox, this.styleOf(0, this.playerId));
  }

  private render(dt: number, alpha: number) {
    if (this.script && !this.script.ok) { this.hud.setScriptStatus(`Script stopped: ${this.script.error}`); this.script = null; }
    this.world.draw(this.prev, this.cur, alpha, this.boosting, dt, this.time);
    this.drawGhost(alpha);
    const me = this.cur.cars.find((c) => c.id === this.playerId);
    if (me) {
      const b = me.body;
      const pc = this.prev.cars.find((c) => c.id === this.playerId) ?? me;
      const t = alpha;
      const car = toThree(pc.body.pos[0] + (b.pos[0] - pc.body.pos[0]) * t, pc.body.pos[1] + (b.pos[1] - pc.body.pos[1]) * t, pc.body.pos[2] + (b.pos[2] - pc.body.pos[2]) * t);
      const s0 = this.settings.creative, rh = this.round?.hud() ?? null;
      const c = this.course, next = c?.timed && !c.done ? c.checkpoints[c.passed] ?? this.settings.creative.zones.find((z) => z.kind === 'finish') ?? null : null;
      // Ball cam needs something to look at: on maps without a ball it follows the next gate
      // ...or, off the clock, the nearest of the map's own balls
      let near: number[] | null = null, best = Infinity;
      if (!this.mapHasBall && !next) for (const e of this.cur.balls) if (e.active) { const d = Math.hypot(e.body.pos[0] - b.pos[0], e.body.pos[1] - b.pos[1], e.body.pos[2] - b.pos[2]) * (e === this.cur.balls[this.camBall] ? 0.6 : 1); if (d < best) { best = d; near = e.body.pos; } }
      if (near) this.camBall = this.cur.balls.findIndex((e) => e.body.pos === near); // stick with one unless another is clearly closer
      const aim = this.mapHasBall ? null : next ? toThree(next.x, next.y, next.z + 150) : near ? toThree(near[0], near[1], near[2]) : null;
      const ball = aim ?? toThree(...this.cur.ball.pos);
      const hasTarget = this.mapHasBall || !!aim, wanted = this.cam.ballCam; if (!hasTarget) this.cam.ballCam = false;
      this.cam.update(dt, car, toThree(b.rot[0], b.rot[1], b.rot[2]), toThree(...b.vel), ball);
      this.cam.ballCam = wanted;
      this.world.map.update(Number(this.prev.tick) + alpha, car, this.cam.cam.position, c ? { next, recharge: c.recharge, taken: this.gameMode === 'mini' && s0.map.rules.game === 'coins' ? this.round?.taken : undefined } : null);
      const s = this.settings;
      const unlimited = (this.arena.getConfig().boostUsedPerSecond ?? 1) === 0;
      this.hud.update({
        boost: me.boost, speed: Math.hypot(...b.vel), supersonic: me.isSupersonic, unlimited,
        showScore: !this.round && (this.mapHasBall || this.settings.creative.zones.some((z) => z.kind === 'goal')), score: this.score, paused: this.paused,
        timeline: this.paused ? { pos: this.scrubTick - this.startTick, len: this.frames.length } : null,
        ballCam: this.cam.ballCam, gamepad: this.controls.gamepadName,
        power: this.powerHud(), blackout: this.finished ? null : rh?.blackout ?? null,
        clock: rh ? rh.clock : c?.timed ? `${fmtTime(c.clock ?? 0)}${c.checkpoints.length ? `   ${c.passed}/${c.checkpoints.length}` : ''}${c.best !== null ? `   best ${fmtTime(c.best)}` : ''}` : s.mode === 'match' ? (this.overtime ? `+${fmt(this.overtimeTicks)}` : fmt(this.clock)) : '',
        countdown: this.countdown > 0 ? Math.ceil(this.countdown / TICK_RATE) : 0,
        mode: (s.mode === 'match' ? `${s.teamSize}v${s.teamSize} · ${s.difficulty === 'allstar' ? 'All-Star' : s.difficulty[0].toUpperCase() + s.difficulty.slice(1)} bots` : this.gameMode !== 'default' ? `${GAME_MODES.find((g) => g.id === this.gameMode)!.name} · ${s.creative.name}` : c ? s.creative.name : 'Freeplay') + (s0.map.twists ? `  ${Twists.title(s0.map.twists)}` : ''),
      });
    }
    this.world.render(this.cam.cam);
  }
}

/** Scale a car, wheels and all. */
function resize(h: HitboxInfo, k = 1): HitboxInfo {
  if (k === 1) return h; const v = (a: number[]) => a.map((x) => x * k) as [number, number, number], w = (q: HitboxInfo['frontWheel']) => ({ radius: q.radius * k, suspensionRest: Math.max(1, q.suspensionRest * k + 14.3 * (1 - k)), offset: v(q.offset) }); // the springs always sag by the same 14 uu
  return { size: v(h.size), offset: v(h.offset), frontWheel: w(h.frontWheel), backWheel: w(h.backWheel) };
}
const still0 = (pos: number[]): Body => ({ pos: [pos[0], pos[1], pos[2]], vel: [0, 0, 0], angVel: [0, 0, 0], rot: [1, 0, 0, 0, 1, 0, 0, 0, 1] });

function ghostPose(c: { body: { pos: number[]; rot: number[] } }) {
  const p = toThree(c.body.pos[0], c.body.pos[1], c.body.pos[2]), q = bodyQuat(c.body as Body, new Quaternion());
  return [p.x, p.y, p.z, q.x, q.y, q.z, q.w].map((v) => +v.toFixed(3));
}

const fmt = (ticks: number) => {
  const s = Math.ceil(ticks / TICK_RATE);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
